import { formatClientDateTime } from '@recued/ui-shared';
import {
  aiAccountEndpoint, aiAccountProviderFor, AI_ACCOUNT_NAMES, isDeviceAiProvider, isFreeRouterModel, type AiProviderSetup,
  type AiAccount, type AiAccountCaller, type AiAccountProvider, type AiAccountResult,
} from '@recued/contracts';

import { AiChangeCancelled, appendScheduleImpact } from './ai-schedule-impact.js';
import { onTokenDayEnd, renderTokenUsage } from './ai-source-usage.js';

export interface AiSourceChoice {
  provider: string;
  provider_name: string;
  base_url: string;
  ai_connection_id: string;
  model: string;
  thinking: 'on' | 'off' | null;
  daily_budget_tokens: number;
  context_window_tokens?: number;
}
interface SourceForm {
  key: string;
  saved?: Record<string, unknown> | null;
  label: string;
  pool?: boolean;
  quick?: boolean;
  save(choice: AiSourceChoice): Promise<void>;
  probe?(choice: AiSourceChoice): Promise<string>;
  clear?(): void;
  cancel?(): void;
}
interface Draft {
  mode: AiAccountProvider | 'key';
  modelFilter?: string;
  choosing?: boolean;
  optionsOpen?: boolean;
  contextOpen?: boolean;
  account: string;
  model: string;
  thinking: string;
  budget: string;
  budgetEnabled?: boolean;
  clientId?: string;
  project?: string;
  profile?: string;
  context: string;
  notice?: string;
  error?: string;
}
const providerName = (p: AiAccountProvider) => AI_ACCOUNT_NAMES[p];
const describe = (error: unknown) => error instanceof Error ? error.message : 'Could not update the AI account. Please try again.';
const setupInfo = {
  poe: { href: 'https://poe.com/api/clients', text: 'Create a Poe OAuth client. The localhost callback works automatically.' },
  huggingface: { href: 'https://huggingface.co/settings/applications',
    text: 'Create a public app without a secret. Enable device code and the openid, profile and inference-api scopes.' },
  copilot: { href: 'https://github.com/settings/applications/new',
    text: 'Register a GitHub OAuth app and enable Device Flow. You need Copilot access.' },
};
const platformDocs: Partial<Record<AiAccountProvider, string>> = {
  chutes: 'https://chutes.ai/docs/sign-in-with-chutes/overview/',
  gemini: 'https://ai.google.dev/gemini-api/docs/oauth',
  claude: 'https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing/set-up-your-app',
};
const usage = {
  chutes: 'https://chutes.ai/account/', gemini: 'https://aistudio.google.com/usage',
  claude: 'https://platform.claude.com/keys/linked-platforms',
  chatgpt: 'https://chatgpt.com/settings/usage', openrouter: 'https://openrouter.ai/settings/keys',
  poe: 'https://poe.com/api/keys', huggingface: 'https://huggingface.co/settings/billing',
  copilot: 'https://github.com/settings/billing/usage',
};
const usageText = (p: AiAccountProvider) => ({
  chutes: 'Uses your Chutes account allowance or balance. The app can run any model your account can access.',
  gemini: 'Uses Gemini API quotas and billing on the selected Google Cloud project. Sign-in requests the Google Cloud scope. A Gemini app subscription does not cover API calls.',
  claude: 'Claude Platform Linked billing (beta) charges the organization you approve. Requests run in the app operator’s workspace. An Admin or Billing user must approve. In test mode, add that person to the app’s test users. Claude Pro and Max plans do not cover these calls.',
  chatgpt: 'Requires an eligible ChatGPT plan and permission to use it. To stop at included usage, turn off extra credits in ChatGPT. This applies to all models sharing the account.',
  openrouter: 'OpenRouter issues a key that Recued stores on your server. The default has no spending limit or expiry. Set a limit when connecting.',
  poe: 'Poe issues a key that spends your points, including add-on points. You can set a key expiration when connecting.',
  huggingface: 'Uses Hugging Face Inference Providers. Check your billing settings for charges beyond included credits.',
  copilot: 'Uses GitHub Copilot credits. Check your GitHub spending limits. Text only, with tools disabled.',
})[p];
const usageSummary: Record<AiAccountProvider, string> = {
  chatgpt: 'To stop at included usage, turn off extra credits in ChatGPT for this account.',
  poe: 'Uses your Poe points, including add-ons.',
  copilot: 'Uses Copilot credits. Text only, with tools disabled.',
  huggingface: 'Inference beyond your included credits may incur charges.',
  openrouter: 'This key can spend your OpenRouter balance up to its limit, if set.',
  gemini: 'The selected Google Cloud project pays for Gemini API calls. Gemini subscriptions don’t cover them.',
  claude: 'Linked billing charges the approved organization. Claude Pro and Max don’t cover these calls.',
  chutes: 'Uses your Chutes allowance or account balance.',
};
const loginAddress = (provider: AiAccountProvider, url: URL) => {
  if (url.username || url.password || url.hash) return false;
  if (provider === 'huggingface') return url.origin === 'https://huggingface.co' && !url.search;
  return url.origin + url.pathname === ({
    chatgpt: 'https://auth.openai.com/api/accounts/authorize', openrouter: 'https://openrouter.ai/auth',
    chutes: 'https://api.chutes.ai/idp/authorize', gemini: 'https://accounts.google.com/o/oauth2/v2/auth',
    claude: 'https://auth.claude.com/oauth/authorize',
    poe: 'https://poe.com/oauth/authorize', copilot: 'https://github.com/login/device',
  })[provider];
};
const accountState = { connected: 'Connected', limited: 'Usage paused', reconnect: 'Sign-in needed', unavailable: 'Setup needed' };
export const AI_ACCOUNT_FOCUS = 'data-recued-ai-account-focus';
const useName = (id: string) => id === 'slot_1' ? 'Slot 1 (fast)' : id === 'slot_2' ? 'Slot 2 (quality)' : 'Pool · ' + id.slice(5);

/** One UI for the same owner-only Connections service in both routes. Keeping
 * drafts per source prevents a second sign-in from moving another slot. */
export function createAiAccountUi(doc: Document, call: AiAccountCaller, redraw: () => void, usesFor?: (id: string) => string[]) {
  const drafts = new Map<string, Draft>();
  const catalogs = new Map<string, NonNullable<AiAccountResult['models']>>();
  let accounts: AiAccount[] = [];
  // Older servers only support the two original flows.
  let providers: AiProviderSetup[] = [{ provider: 'chatgpt' }, { provider: 'openrouter' }];
  let disposed = false;
  let working: { key: string; text: string; kind: 'list' | 'action'; focus?: string; nextFocus?: string } | undefined;
  let feedbackAccount: string | undefined;
  let loadError = '';
  let login: { popup?: Window; attempt?: string; cancelled: boolean; wake?(): void;
    device?: { url: string; code: string; provider: AiAccountProvider } } | undefined;
  let confirming: AiAccount | undefined;
  let impactAvailable = false;
  let cancelUsageReset: (() => void) | undefined;
  let scheduledDay: string | undefined;
  const manager: Draft = { mode: 'chatgpt', account: '', model: '', budget: '', context: '', thinking: '' };
  // A redraw replaces the forms. Keep keyboard focus in the initiating
  // source, including through the disabled interval of an async action.
  const focusKey = () => doc.activeElement?.getAttribute?.(AI_ACCOUNT_FOCUS) ?? undefined;
  function identify<T extends HTMLElement>(el: T, key: string, part: string): T {
    el.setAttribute(AI_ACCOUNT_FOCUS, key + '/' + part);
    return el;
  }
  const draw = (target = focusKey()) => {
    if (disposed) return;
    redraw();
    if (!target || !doc.querySelectorAll || target === focusKey()) return;
    const active = doc.activeElement;
    for (const el of doc.querySelectorAll<HTMLElement>('[' + AI_ACCOUNT_FOCUS + ']')) {
      if (el.getAttribute(AI_ACCOUNT_FOCUS) !== target || el.matches(':disabled')) continue;
      // WebKit can leave focus on the containing route after a pointer click.
      if (active && !active.contains(el)) return;
      el.focus({ preventScroll: true });
      if (doc.activeElement === el) break;
    }
  };
  const node = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '', cls = '') => {
    const el = doc.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  function button(parent: HTMLElement, text: string, fn: () => void, primary = false) {
    const el = node(parent, 'button', text, 'rx-btn ' + (primary ? 'rx-btn-primary' : 'rx-btn-outline') + ' rx-btn-sm');
    el.type = 'button';
    el.disabled = !!working;
    el.addEventListener('click', fn);
    return el;
  }
  function link(parent: HTMLElement, label: string, href: string) {
    const el = node(parent, 'a', label);
    el.href = href;
    if (href.startsWith('https:')) { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
    return el;
  }
  function fillSelect(el: HTMLSelectElement, value: string, choices: string[][]) {
    if (el.firstChild) el.replaceChildren();
    for (const [id, text] of choices) node(el, 'option', text).value = id!;
    el.value = value;
  }
  function select(parent: HTMLElement, name: string, value: string, choices: string[][], change: (v: string) => void) {
    const label = node(parent, 'label', name, 'ai-models-field');
    const el = node(label, 'select');
    fillSelect(el, value, choices);
    el.disabled = !!working;
    el.addEventListener('change', () => change(el.value));
    return el;
  }
  const update = (res: AiAccountResult) => {
    if (res.accounts) {
      accounts = res.accounts;
      impactAvailable = res.schedule_impact_available === true;
    }
    if (res.providers) providers = res.providers;
    return res;
  };
  async function run(key: string, draft: Draft, text: string, fn: () => Promise<void>, kind: 'list' | 'action' = 'action') {
    if (disposed || working) return;
    working = { key, text, kind, focus: focusKey() };
    draft.error = draft.notice = undefined;
    draw();
    try { await fn(); } catch (e) { if (!(e instanceof AiChangeCancelled)) draft.error = describe(e); }
    finally {
      const focus = focusKey();
      // Successful sign-in or a pool add replaces its own initiating control.
      // Leave focus alone if the user has moved on during the request.
      const target = focus === key + '/cancel-login' ? working.focus
        : focus && focus === working.focus ? working.nextFocus ?? focus : focus;
      working = undefined;
      draw(target);
    }
  }
  const load = () => {
    feedbackAccount = undefined;
    return run('manager', manager, 'Reading saved AI accounts…', async () => {
      try { update(await call({ action: 'list' })); loadError = ''; }
      catch (error) { loadError = describe(error); throw error; }
    }, 'list');
  };
  const models = async (draft: Draft) => {
    const id = draft.account;
    const entries = (await call({ action: 'models', id })).models ?? [];
    if (disposed || id !== draft.account) return;
    catalogs.set(id, entries);
    draft.modelFilter = '';
    if (!entries.length) throw new Error('No available models were returned for this account.');
    if (!draft.model) draft.model = entries[0]!.id;
  };
  const cancel = () => {
    if (!login) return;
    login.cancelled = true;
    login.popup?.close();
    login.wake?.();
    if (login.attempt) {
      void call({ action: 'cancel', attempt: login.attempt }).catch(() => {});
      login.attempt = undefined;
    }
  };
  function connect(key: string, draft: Draft, provider: AiAccountProvider, saved?: AiAccount) {
    if (disposed || working) return;
    const setup = providers.find(p => p.provider === provider);
    if (key === 'manager') feedbackAccount = saved?.id ?? '';
    if (!setup || setup.unavailable) { draft.error = setup?.unavailable ?? 'Update the server to connect this account.'; draw(); return; }
    const client_id = setup.needs_client_id ? draft.clientId?.trim() : undefined;
    if (setup.needs_client_id && !client_id) { draft.error = 'Enter the public OAuth client ID first.'; draw(); return; }
    const project = provider === 'gemini' && !saved ? setup.project_id ?? draft.project?.trim() : undefined;
    if (provider === 'gemini' && !saved && !project) {
      draft.error = 'Enter the Google Cloud project ID that should pay for usage.'; draw(); return;
    }
    const profile = provider === 'claude' ? draft.profile ?? (setup.profiles?.length === 1 ? setup.profiles[0] : undefined) : undefined;
    if (provider === 'claude' && (!profile || !setup.profiles?.includes(profile))) {
      draft.error = 'Choose the Claude customer profile for this organization.'; draw(); return;
    }
    const device = isDeviceAiProvider(provider);
    // Open synchronously with the click, before the RPC. The provider has no
    // opener and the callback contains no HTML or postMessage relay.
    const popup = device ? undefined : doc.defaultView?.open('about:blank', '_blank') ?? undefined;
    if (!device && !popup) { draft.error = 'Allow the sign-in popup and try again.'; draw(); return; }
    if (popup) popup.opener = null;
    const current: NonNullable<typeof login> = { popup, cancelled: false };
    login = current;
    void run(key, draft, device ? 'Requesting a device code…' : 'Finish signing in on the computer running Recued, then return here.', async () => {
      try {
        const start = await call({ action: 'start', provider, ...(saved ? { account_id: saved.id } : {}),
          ...(client_id ? { client_id } : {}), ...(project ? { project_id: project } : {}), ...(profile ? { profile_id: profile } : {}) });
        if (!start.attempt || !start.authorize_url) throw new Error('The server could not start sign-in.');
        current.attempt = start.attempt;
        const url = new URL(start.authorize_url);
        if (!loginAddress(provider, url)) throw new Error('Unexpected sign-in address.');
        if (disposed || current.cancelled) return;
        if (device) {
          if (!start.user_code) throw new Error('The provider did not send a sign-in code.');
          current.device = { url: url.href, code: start.user_code, provider };
          working!.text = 'Enter this code on the verification page. Keep this tab open.';
          draw();
        } else popup!.location.replace(url.href);
        let delay = start.poll_after_ms;
        while (!disposed && !current.cancelled) {
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, device ? Math.max(500, delay ?? 5000) : 850);
            current.wake = () => { clearTimeout(timer); resolve(); };
          });
          if (disposed || current.cancelled) return;
          const result = await call({ action: 'poll', attempt: start.attempt });
          if (disposed || current.cancelled) return;
          // Some identity providers isolate the popup from its opener, so
          // popup.closed is unreliable. The server owns the attempt timeout.
          if (result.pending) { delay = result.poll_after_ms; continue; }
          if (!result.id) throw new Error('Sign-in was cancelled. Your existing settings were kept.');
          current.attempt = undefined;
          update(result);
          popup?.close();
          login = undefined;
          if (draft.account !== result.id) { draft.model = ''; draft.context = ''; }
          draft.account = result.id;
          draft.clientId = draft.profile = draft.project = undefined;
          draft.notice = result.notice ?? (key === 'manager' ? providerName(provider) + ' connected.' : 'Connected. Choose a model and save to use it here.');
          if (key !== 'manager') {
            draft.optionsOpen = false;
            working!.nextFocus = key + '/model';
            working!.text = 'Loading models…';
            draw();
          }
          if (key !== 'manager' && accounts.find(a => a.id === result.id)?.status === 'connected') await models(draft);
          return;
        }
      } finally {
        if (current.attempt) void call({ action: 'cancel', attempt: current.attempt }).catch(() => {});
        popup?.close();
        login = undefined;
      }
    });
  }
  function status(parent: HTMLElement, key: string, draft: Draft) {
    if (working?.key === key) {
      const panel = node(parent, 'div', '', 'rq-ai-feedback');
      const progress = node(panel, 'p', working.text);
      progress.setAttribute('role', 'status');
      progress.tabIndex = -1;
      if (working.focus) progress.setAttribute(AI_ACCOUNT_FOCUS, working.focus);
      if (login?.device) {
        const { url, code, provider } = login.device;
        const row = node(panel, 'div', '', 'rq-ai-actions rq-ai-device');
        node(row, 'code', code).setAttribute('aria-label', 'Device code');
        const clipboard = doc.defaultView?.navigator?.clipboard;
        if (clipboard?.writeText) {
          const copy = button(row, 'Copy code', () => {
            void clipboard.writeText(code).then(() => { copy.textContent = 'Copied'; },
              () => { progress.textContent = 'Select the code and copy it by hand.'; });
          });
          copy.disabled = false;
          copy.setAttribute('aria-live', 'polite');
        }
        link(row, 'Verify with ' + providerName(provider), url);
      }
      if (login) {
        const stop = identify(button(panel, 'Cancel sign-in', cancel), key, 'cancel-login');
        stop.disabled = false;
      }
    }
    if (draft.error) node(parent, 'p', draft.error, 'ai-models-form-error rq-ai-feedback').setAttribute('role', 'alert');
    else if (draft.notice) node(parent, 'p', draft.notice, 'rq-ai-feedback').setAttribute('role', 'status');
  }
  function badge(parent: HTMLElement, account: AiAccount) {
    const el = node(parent, 'span', accountState[account.status], 'rq-ai-badge');
    el.setAttribute('data-status', account.status);
  }
  function accountActions(parent: HTMLElement, key: string, draft: Draft, account: AiAccount) {
    const managerView = key === 'manager';
    const scope = managerView ? account.id : key;
    const unavailable = providers.find(p => p.provider === account.provider)?.unavailable;
    const renewable = account.provider === 'chatgpt' || account.provider === 'gemini'
      || account.provider === 'chutes' || isDeviceAiProvider(account.provider);
    if (unavailable || account.status === 'unavailable') {
      node(parent, 'p', unavailable ?? 'The server’s OAuth app or billing setup has changed. Check it before using this account.', 'rq-ai-note');
    } else if (account.status === 'limited') {
      const message = account.operator_limited
        ? 'The Claude app operator hit its monthly spend cap. This affects all organizations linked to this app.'
        : 'All models using this account are paused.';
      node(parent, 'p', message + (account.retry_at ? ' Check again after ' + formatClientDateTime(account.retry_at)
        : ' Check your balance before resuming.'), 'rq-ai-note');
    } else if (account.status === 'reconnect') {
      node(parent, 'p', account.provider === 'claude' ? 'Disconnect this account in Connections and link the Claude organization again.'
        : renewable ? 'Sign in again to renew this connection.' : 'Connect a new ' + providerName(account.provider) + ' key and select it for this model.', 'rq-ai-note');
    }
    const actions = node(parent, 'div', '', 'rq-ai-actions');
    if (account.status === 'limited' && !unavailable) {
      identify(button(actions, account.operator_limited ? 'Resume all linked Claude accounts' : 'Resume account', () => {
        if (managerView) feedbackAccount = account.id;
        void run(key, draft, 'Resuming…', async () => {
          update(await call({ action: 'resume', id: account.id, ...(account.operator_limited ? { operator_limited: true } : {}) }));
          working!.nextFocus = managerView ? 'manager/refresh' : key + '/model';
          if (!managerView && !draft.model && accounts.some(a => a.id === account.id && a.status === 'connected')) {
            await models(draft);
          }
        });
      }, true), scope, 'resume');
    }
    if (renewable && !unavailable && (managerView || account.status === 'reconnect')) {
      identify(button(actions, 'Reconnect', () => connect(key, draft, account.provider, account), account.status === 'reconnect'), scope, 'reconnect');
    }
    if (account.provider === 'openrouter' && account.key_usage_available && account.status !== 'reconnect') {
      identify(button(actions, 'Check key usage', () => {
        if (managerView) feedbackAccount = account.id;
        void run(key, draft, 'Checking OpenRouter key usage…', async () => {
          const { router_usage: usage } = await call({ action: 'balance', id: account.id });
          if (!usage) throw new Error('OpenRouter did not report key usage.');
          const credits = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 8 });
          draft.notice = account.label + ' used ' + credits(usage.daily) + ' credits today on this key.'
            + (usage.remaining === undefined ? ' No remaining key limit reported.'
              : ' ' + credits(usage.remaining) + ' credits left on its key limit.'
                + (usage.reset_at ? ' The key limit resets on ' + formatClientDateTime(usage.reset_at) + '.'
                  : usage.reset ? ' The key limit resets ' + usage.reset + '.' : ''));
        });
      }), scope, 'balance');
    }
    if (account.provider === 'poe' && account.status !== 'reconnect') {
      identify(button(actions, 'Check points', () => {
        if (managerView) feedbackAccount = account.id;
        void run(key, draft, 'Checking Poe points…', async () => {
          const { points } = await call({ action: 'balance', id: account.id });
          if (points === undefined) throw new Error('Poe did not report a balance.');
          draft.notice = account.label + ' has ' + points.toLocaleString() + ' points, including add-ons.';
        });
      }), scope, 'balance');
    }
    link(actions, account.provider === 'chatgpt' ? 'Plan and credits' : 'Usage limits', usage[account.provider]);
    return actions;
  }
  function signIn(parent: HTMLElement, key: string, draft: Draft, provider: AiAccountProvider, another = false) {
    const setup = providers.find(p => p.provider === provider);
    const name = providerName(provider);
    if (!setup || setup.unavailable) {
      const hint = node(parent, 'p', setup?.unavailable ?? 'Update the server to connect this account.', 'rq-ai-note');
      if (platformDocs[provider]) link(hint, ' Provider setup guide', platformDocs[provider]);
      return;
    }
    if (provider === 'gemini') {
      if (setup.project_id) node(parent, 'p', 'Billing project ' + setup.project_id, 'rq-ai-note');
      else {
        const input = node(node(parent, 'label', 'Google Cloud project ID for sign-in', 'ai-models-field'), 'input');
        identify(input, key, 'project').setAttribute('aria-label', 'Google Cloud project ID for sign-in');
        input.placeholder = 'my-cloud-project';
        input.value = draft.project ?? '';
        input.disabled = !!working;
        input.addEventListener('input', () => { draft.project = input.value; });
      }
    }
    if (provider === 'claude') {
      const profiles = setup.profiles ?? [];
      if (!profiles.length) {
        node(parent, 'p', 'All configured customer profiles are linked. Select a saved account or configure another profile on the server.', 'rq-ai-note');
        return;
      }
      if (!profiles.includes(draft.profile ?? '')) draft.profile = undefined;
      if (profiles.length === 1) node(parent, 'p', 'Customer profile ' + profiles[0], 'rq-ai-note');
      else identify(select(parent, 'Claude customer profile', draft.profile ?? '',
        [['', 'Choose a customer profile'], ...profiles.map(id => [id, id])], value => { draft.profile = value; }), key, 'profile')
        .setAttribute('aria-label', 'Claude customer profile');
    }
    if (setup.needs_client_id && (provider === 'poe' || provider === 'huggingface' || provider === 'copilot')) {
      const info = setupInfo[provider];
      const hint = node(parent, 'p', info.text + ' ', 'rq-ai-note');
      link(hint, 'Register app', info.href);
      const label = node(parent, 'label', name + ' OAuth client ID', 'ai-models-field');
      const input = identify(node(label, 'input'), key, 'client');
      input.type = 'text';
      input.autocomplete = 'off';
      input.placeholder = 'Public client ID only';
      input.value = draft.clientId ?? '';
      input.disabled = !!working;
      input.addEventListener('input', () => { draft.clientId = input.value; });
    }
    const action = provider === 'claude' ? 'Link your Claude organization'
      : another ? 'Connect another account' : provider === 'chatgpt' ? 'Continue with ChatGPT' : 'Connect ' + name;
    identify(button(parent, action, () => connect(key, draft, provider), !another), key, 'connect');
    const note = node(parent, 'p', '', 'rq-ai-note');
    if (!isDeviceAiProvider(provider)) node(note, 'span', 'Sign in on the computer running Recued. ');
    node(note, 'span', usageText(provider));
  }
  const renderManager = (parent: HTMLElement) => {
    const day = accounts[0]?.usage?.day;
    if (day && day !== scheduledDay) {
      cancelUsageReset?.();
      scheduledDay = day;
      cancelUsageReset = onTokenDayEnd(doc, day, () => {
        if (disposed) return;
        for (const account of accounts) delete account.usage;
        if (!working) void load();
        else draw();
      });
    }
    parent.replaceChildren();
    const section = node(parent, 'div', '', 'rq-ai');
    const toolbar = node(section, 'div', '', 'rq-ai-actions rq-ai-toolbar');
    node(toolbar, 'strong', accounts.length ? 'Saved accounts (' + accounts.length + ')' : 'Saved accounts');
    identify(button(toolbar, 'Refresh accounts', () => { confirming = undefined; void load(); }), 'manager', 'refresh');
    link(toolbar, 'Choose models in AI / Models', '#settings/ai-models/providers');
    if (feedbackAccount === undefined) status(section, 'manager', manager);
    if (!accounts.length && !working && !manager.error) {
      node(section, 'p', 'Connect once, then use different models from the same account in both slots and the pool.', 'rq-ai-note');
    }
    for (const account of accounts) {
      const group = node(section, 'div', '', 'rq-ai-account');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', providerName(account.provider) + ', ' + account.label);
      const identity = node(group, 'div', '', 'rq-ai-identity');
      const heading = node(identity, 'div', '', 'rq-ai-heading');
      node(heading, 'strong', providerName(account.provider));
      badge(heading, account);
      node(identity, 'div', account.label, 'rq-ai-address');
      node(identity, 'p', account.uses.length ? 'Used by ' + account.uses.map(useName).join(', ') : 'No models use this account yet.', 'rq-ai-note');
      if (account.usage?.sources.length) {
        const usage = node(identity, 'div');
        node(usage, 'strong', 'Daily usage in Recued');
        for (const row of account.usage.sources) {
          const label = useName(row.source) + ' · ' + row.model;
          node(usage, 'div', label, 'rq-ai-note');
          renderTokenUsage(doc, usage, label, account.usage.day, row.tokens_today, row.limit);
        }
      }
      if (confirming?.id === account.id) {
        const warning = node(group, 'div', '', 'rq-ai-confirm');
        node(warning, 'strong', 'Disconnect ' + account.label + ' everywhere?');
        if (account.uses.length) node(warning, 'p', 'The models listed above will stop working until you choose another account.');
        if (account.provider === 'claude') node(warning, 'p', 'This also unlinks the organization from the app in Claude Platform and ends linked billing.');
        const row = node(warning, 'div', '', 'rq-ai-actions');
        identify(button(row, 'Cancel', () => { confirming = undefined; draw(account.id + '/disconnect'); }), account.id, 'cancel');
        const confirm = identify(button(row, 'Disconnect everywhere', () => {
          feedbackAccount = account.id;
          void run('manager', manager, 'Disconnecting…', async () => {
            const result = update(await call({ action: 'disconnect', id: account.id, uses: confirming!.uses }));
            confirming = undefined;
            feedbackAccount = undefined;
            working!.nextFocus = 'manager/refresh';
            manager.notice = result.notice ?? account.label + ' disconnected.';
          });
        }), account.id, 'confirm');
        confirm.className += ' rx-btn-danger';
        if (impactAvailable && !working && account.uses.length) {
          appendScheduleImpact(call, { kind: 'account', id: account.id }, warning, confirm);
          warning.appendChild(row);
        }
      } else {
        const actions = accountActions(node(group, 'div', '', 'rq-ai-tools'), 'manager', manager, account);
        identify(button(actions, 'Disconnect', () => {
          confirming = account;
          draw(account.id + '/cancel');
        }), account.id, 'disconnect').className += ' rq-ai-remove';
      }
      if (feedbackAccount === account.id) status(group, 'manager', manager);
    }
    const add = node(section, 'div', '', 'rq-ai-add');
    node(add, 'strong', accounts.length ? 'Connect another account' : 'Connect an account');
    const actions = node(add, 'div', '', 'rq-ai-signin');
    identify(select(actions, 'Provider', manager.mode, providers.map(p => [p.provider, providerName(p.provider)]), id => {
      manager.mode = id as AiAccountProvider;
      manager.profile = manager.project = manager.clientId = manager.error = manager.notice = undefined;
      feedbackAccount = '';
      draw();
    }), 'manager', 'provider');
    if (manager.mode !== 'key') signIn(actions, 'manager', manager, manager.mode);
    if (feedbackAccount === '') status(add, 'manager', manager);
  };
  function renderModelPicker(source: HTMLElement, draft: Draft, form: SourceForm) {
    const options = catalogs.get(draft.account) ?? [];
    const filter = options.length > 12 ? node(source, 'div', '', 'rq-ai-search') : undefined;
    const fields = node(source, 'div', '', 'rq-ai-fields rq-ai-models');
    const model = identify(select(fields, 'Model', draft.model, [], value => {
      draft.model = value;
      draft.modelFilter = draft.context = '';
      draft.notice = draft.error = undefined;
      draw();
    }), form.key, 'model');
    model.setAttribute('aria-label', form.label + ' model');
    const count = filter && node(filter, 'span', '', 'rq-ai-note');
    const updateChoices = () => {
      const term = filter ? draft.modelFilter?.trim().toLowerCase() : '';
      const matches = term ? options.filter(m => (m.name + ' ' + m.id).toLowerCase().includes(term)) : options;
      const rows = matches.map(m => [m.id, m.name]);
      // Typing a query must never change the model that Test or Save would use.
      if (!draft.model) rows.unshift(['', 'Choose a model']);
      else if (!matches.some(m => m.id === draft.model)) {
        const current = options.find(m => m.id === draft.model);
        rows.unshift([draft.model, current ? current.name + ' (selected)' : draft.model + (options.length ? ' (saved)' : '')]);
      }
      fillSelect(model, draft.model, rows);
      if (count) count.textContent = term
        ? matches.length === 0 ? 'No matches' : matches.length === 1 ? '1 match' : matches.length + ' matches'
        : options.length + ' models';
    };
    if (filter && count) {
      const input = identify(node(filter, 'input'), form.key, 'filter');
      input.type = 'search';
      input.placeholder = 'Filter models by name or ID';
      input.setAttribute('aria-label', form.label + ' filter models');
      input.value = draft.modelFilter ?? '';
      input.disabled = !!working;
      input.addEventListener('input', () => { draft.modelFilter = input.value; updateChoices(); });
      count.setAttribute('role', 'status');
    }
    updateChoices();
    return fields;
  }
  function renderSource(parent: HTMLElement, form: SourceForm): boolean {
    const { saved, key, label } = form;
    const savedId = typeof saved?.ai_connection_id === 'string' ? saved.ai_connection_id : '';
    const savedMode = savedId && saved ? aiAccountProviderFor(saved) : undefined;
    const draft: Draft = drafts.get(key) ?? {
      mode: savedMode ?? (form.quick ? accounts.find(a => a.status === 'connected')?.provider ?? 'chatgpt' : 'key'),
      choosing: !saved && !form.quick,
      account: savedId, model: savedId ? String(saved?.model ?? '') : '', thinking: String(saved?.thinking ?? ''),
      budget: String((form.pool ? saved?.daily_cap_tokens : saved?.daily_budget_tokens) || ''),
      context: String(saved?.context_window_tokens || ''),
    };
    drafts.set(key, draft);
    const source = node(parent, 'div', '', 'rq-ai');
    const controls = node(source, 'div', '', 'rq-ai-fields');
    const available = accounts.filter(a => a.provider === draft.mode);
    const selected = available.find(a => a.id === draft.account);
    const clearMessages = () => { draft.error = draft.notice = undefined; };
    const field = (el: HTMLElement, name: string) => {
      identify(el, key, name).setAttribute('aria-label', label + ' ' + name);
    };
    const changeMode = (mode: string) => {
      draft.choosing = !mode;
      draft.mode = (mode || 'key') as Draft['mode'];
      draft.profile = draft.project = draft.clientId = undefined;
      draft.optionsOpen = false;
      const restore = savedId && mode === savedMode;
      draft.account = restore ? savedId : '';
      draft.modelFilter = '';
      draft.model = restore ? String(saved?.model ?? '') : '';
      draft.context = restore ? String(saved?.context_window_tokens || '') : '';
      clearMessages();
    };
    const chooseAccount = (id: string) => {
      const account = accounts.find(a => a.id === id);
      if (account && draft.choosing) changeMode(account.provider);
      draft.account = id;
      draft.modelFilter = '';
      const restore = id && id === savedId;
      draft.model = restore ? String(saved?.model ?? '') : '';
      draft.context = restore ? String(saved?.context_window_tokens || '') : '';
      draft.optionsOpen = false;
      clearMessages();
      if (account?.status === 'connected') void run(key, draft, 'Loading models…', () => models(draft));
      else draw();
    };
    const accountOption = (a: AiAccount) => [a.id,
      (draft.choosing ? providerName(a.provider) + ' · ' : '') + a.label
      + (a.status === 'connected' ? '' : ' · ' + accountState[a.status])];
    const reuse = draft.choosing && accounts.length > 0;
    if (reuse) {
      const picker = select(controls, 'Use a saved account', '',
        [['', 'Choose a saved account'], ...accounts.map(accountOption)], chooseAccount);
      // The picker becomes the provider-specific account field after selection.
      identify(picker, key, 'account').setAttribute('aria-label', label + ' saved account');
    }
    field(select(controls, reuse ? 'Or connect with' : 'Authentication', draft.choosing ? '' : draft.mode, [
      ...(!saved && !form.quick ? [['', 'Choose sign-in, API key or local model']] : []),
      ...providers.map(p => {
        const count = accounts.filter(a => a.provider === p.provider).length;
        return [p.provider, providerName(p.provider) + ' account'
          + (p.unavailable ? ' · Setup needed' : count ? ' · ' + count + ' saved' : '')];
      }),
      ['key', 'API key or local model'],
    ], mode => { changeMode(mode); draw(); }), 'authentication');
    if (loadError) {
      const error = node(source, 'div', '', 'rq-ai-actions');
      node(error, 'span', loadError).setAttribute('role', 'alert');
      identify(button(error, 'Retry accounts', () => void load()), key, 'retry');
    }
    if (draft.choosing) {
      status(source, key, draft);
      return true;
    }
    const provider = draft.mode;
    if (provider === 'key') return false;
    if (available.length) field(select(controls, 'Account', selected?.id ?? '', [
      ['', 'Choose a saved account'], ...available.map(accountOption),
    ], chooseAccount), 'account');
    const manage = (parent: HTMLElement) => link(parent, 'Manage in Connections', '#connections/others/ai-accounts');
    const details = (parent: HTMLElement, name: string, part: 'optionsOpen' | 'contextOpen') => {
      const panel = node(parent, 'details');
      panel.open = !!draft[part];
      identify(node(panel, 'summary', name), key, part);
      panel.addEventListener('toggle', () => { draft[part] = panel.open; });
      return panel;
    };
    const actionsForForm = () => {
      const actions = node(source, 'div', '', 'rq-ai-actions rq-ai-submit');
      if (form.cancel) identify(button(actions, 'Cancel edit', form.cancel), key, 'cancel');
      if (form.clear) {
        const clear = identify(button(actions, 'Clear slot', form.clear), key, 'clear');
        clear.className += ' rq-ai-remove';
        clear.setAttribute('data-recued-ai-models-slot-clear', key);
      }
      return actions;
    };
    if (!selected) {
      if (draft.account && !loadError && !working) {
        node(source, 'p', 'This account is disconnected. Choose another account to use this model.', 'rq-ai-note');
      }
      const signin = node(source, 'div', '', 'rq-ai-signin');
      signIn(signin, key, draft, provider, !!available.length);
      manage(signin);
      status(source, key, draft);
      if (form.clear || form.cancel) actionsForForm();
      return true;
    }

    const shared = (usesFor?.(selected.id) ?? selected.uses).filter(id => id !== key);
    const heading = node(source, 'div', '', 'rq-ai-heading');
    badge(heading, selected);
    if (shared.length) node(heading, 'span', 'Shared with ' + shared.map(useName).join(', '), 'rq-ai-note');
    const blocked = selected.status !== 'connected' || !!providers.find(p => p.provider === provider)?.unavailable;
    const showRecovery = blocked || provider === 'poe' || selected.key_usage_available;
    if (showRecovery) manage(accountActions(source, key, draft, selected));
    const fields = renderModelPicker(source, draft, form);
    field(select(fields, 'Thinking', draft.thinking, [['', 'Provider default'], ['off', 'Off'], ['on', 'On']],
      value => { draft.thinking = value; clearMessages(); draw(); }), 'thinking');
    const refresh = identify(button(fields, catalogs.get(selected.id)?.length ? 'Refresh models' : 'Load models',
      () => void run(key, draft, 'Loading models…', () => models(draft))), key, 'models');
    refresh.disabled = !!working || blocked;

    const limitLabel = node(source, 'label', '', 'ai-account-budget');
    const cap = identify(node(limitLabel, 'input'), key, 'cap');
    cap.type = 'checkbox';
    cap.checked = draft.budgetEnabled ?? !!draft.budget;
    cap.disabled = !!working;
    node(limitLabel, 'span', 'Pause this model at a daily token limit');
    const clearFeedback = () => {
      clearMessages();
      source.querySelector?.('.rq-ai-feedback')?.remove();
      source.querySelector?.('[aria-invalid]')?.removeAttribute('aria-invalid');
    };
    const numberInput = (parent: HTMLElement, name: 'budget' | 'context', title: string) => {
      const input = identify(node(node(parent, 'label', title, 'ai-models-field'), 'input'), key, name);
      input.type = 'number'; input.min = '1'; input.step = '1'; input.value = draft[name];
      input.inputMode = 'numeric';
      input.disabled = !!working;
      input.addEventListener('input', () => { clearFeedback(); draft[name] = input.value; });
      return input;
    };
    const limits = node(source, 'div', '', 'rq-ai-limit');
    limits.hidden = !cap.checked;
    const budget = numberInput(limits, 'budget', 'Daily token budget');
    node(limits, 'p', 'At the limit, this model pauses until midnight UTC. Other models keep their own limits.', 'rq-ai-note');
    cap.addEventListener('change', () => {
      clearFeedback();
      draft.budgetEnabled = cap.checked;
      limits.hidden = !cap.checked;
      if (cap.checked) budget.focus();
    });
    const extra = node(source, 'div', '', 'rq-ai-extra');
    const advanced = details(extra, 'Context window', 'contextOpen');
    const context = numberInput(advanced, 'context', 'Context window in tokens');
    context.placeholder = 'Provider default';
    const more = details(extra, 'Account options', 'optionsOpen');
    if (!showRecovery) manage(accountActions(more, key, draft, selected));
    signIn(node(more, 'div', '', 'rq-ai-signin'), key, draft, provider, true);
    node(source, 'p', usageSummary[provider], 'rq-ai-note');
    if (form.pool && draft.model && (provider !== 'openrouter' || !isFreeRouterModel(draft.model))) {
      node(source, 'p', 'This model can use plan allowance or paid credits. Free-only requests skip it.', 'rq-ai-note');
    }
    const submit = (test: boolean) => {
      const invalid = (input: HTMLInputElement) => input.validity?.badInput
        || !Number.isSafeInteger(Number(input.value)) || Number(input.value) < 1;
      const warn = (parent: HTMLElement, input: HTMLInputElement, message: string) => {
        clearFeedback();
        input.setAttribute('aria-invalid', 'true');
        node(parent, 'p', message, 'rq-ai-feedback').setAttribute('role', 'alert');
        input.focus();
      };
      if (cap.checked && invalid(budget)) {
        warn(limits, budget, 'Enter a positive whole number for the daily limit or switch it off.');
        return;
      }
      if ((context.value || context.validity?.badInput) && invalid(context)) {
        advanced.open = true;
        warn(advanced, context, 'Enter a positive whole number for the context window or leave it blank.');
        return;
      }
      void run(key, draft, test ? 'Testing model…' : 'Saving model…', async () => {
        const address = aiAccountEndpoint(provider);
        const choice: AiSourceChoice = {
          provider: address.provider, provider_name: providerName(provider), base_url: address.base_url ?? '',
          ai_connection_id: selected.id, model: draft.model, daily_budget_tokens: cap.checked ? Number(draft.budget) : 0,
          ...(draft.context ? { context_window_tokens: Number(draft.context) } : {}),
          thinking: draft.thinking === 'on' || draft.thinking === 'off' ? draft.thinking : null,
        };
        if (test && form.probe) {
          try { draft.notice = await form.probe(choice); }
          finally { update(await call({ action: 'list' }).catch(() => ({}))); }
        }
        else {
          await form.save(choice);
          if (form.pool && !saved) {
            working!.nextFocus = key + '/account';
            drafts.set(key, {
              mode: 'key', choosing: true, account: '', model: '', thinking: '', budget: '', context: '',
              notice: choice.model + ' added to the pool.',
            });
          } else draft.notice = 'Model saved.';
        }
      });
    };
    const actions = actionsForForm();
    const disabled = !!working || !draft.model || blocked;
    if (form.probe) identify(button(actions, 'Test connection', () => submit(true)), key, 'test').disabled = disabled;
    identify(button(actions, form.quick ? 'Save and start chatting' : form.pool ? 'Save pool model' : 'Save slot',
      () => submit(false), true), key, 'save').disabled = disabled;
    status(source, key, draft);
    return true;
  }
  return {
    // Loading the account list locks the account controls, but leaving
    // Settings or Connections during this read cannot discard a change.
    load, renderSource, renderManager, busy: () => !!working && working.kind !== 'list',
    reset(key: string) { drafts.delete(key); },
    label(id: unknown) { return accounts.find(a => a.id === id)?.label; },
    dispose() { disposed = true; cancelUsageReset?.(); cancel(); drafts.clear(); catalogs.clear(); },
  };
}
