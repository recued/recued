/** Connections-owned inference grants. Unlike general API connections these
 * cannot be used for arbitrary URLs, raw operations or exported credentials. */
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  aiAccountEndpoint, AI_ACCOUNT_NAMES, AI_ACCOUNT_PROVIDERS, isDeviceAiProvider, isPlatformAiProvider, RpcError, type AiAccountProvider,
  type AiAccount, type AiAccountRequest, type AiAccountResult,
} from '@recued/contracts';
import {
  completeChatGpt, createAnthropicAdapter, createGoogleAdapter, createOpenAIAdapter, LLMError, readBoundedProviderJson,
  type LLMAdapter, type LLMSlot,
} from '@recued/llm';
import { encryptSync, decryptSync } from '../storage/secret-text.js';
import {
  hasPlanAccess, listenForAiConsent, exchangeAiCode, refreshAiGrant, revokeAiGrant,
  type AiAttempt, type AiGrant,
} from './ai-oauth.js';
import { aiFetch, RefreshDelayed, RefreshRejected } from './ai-oauth-http.js';
import {
  isPlatformGrant, platformRegistration, platformSetup, platformUnavailable, refreshPlatformGrant, revokePlatformGrant,
} from './ai-platform-oauth.js';
import { refreshDeviceGrant, startDeviceSignIn, type DeviceAttempt } from './ai-device-oauth.js';
import { createCopilotTransport, type CopilotTransport } from './ai-copilot.js';

interface Stored {
  label: string;
  grant: AiGrant;
  reconnect?: boolean;
  rotating?: boolean;
  renew_after?: number;
  limited?: boolean;
  retry_at?: number;
}
interface Row { id: string; revision: number; ciphertext: string }
interface Account extends Stored { id: string; revision: number }
type Uses = (id: string) => string[];
type Binding = Pick<LLMSlot, 'provider' | 'api_key' | 'ai_connection_id' | 'base_url' | 'model'>;
const reject = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = () => reject('This AI connection changed. Reload the account list and try again.');
const missing = 'Reconnect the AI account in Settings → AI/Models.';

const expired = (grant: AiGrant) => 'expires' in grant && grant.expires !== undefined && grant.expires <= Date.now()
  && (!('refresh' in grant && grant.refresh)
    || (isPlatformGrant(grant) && grant.refreshExpires !== undefined && grant.refreshExpires <= Date.now()));
const grantStatus = (a: Stored): AiAccount['status'] => a.reconnect || !hasPlanAccess(a.grant) || expired(a.grant) ? 'reconnect'
  : a.limited && (!a.retry_at || a.retry_at > Date.now()) ? 'limited' : 'connected';

const needsRegistration = (provider: AiAccountProvider) => provider === 'poe' || isDeviceAiProvider(provider);
function registration(provider: AiAccountProvider, accounts: Account[]) {
  const configured = process.env['RECUED_' + provider.toUpperCase() + '_CLIENT_ID']?.trim();
  const grant = accounts.find(a => a.grant.provider === provider)?.grant;
  return configured || (grant && 'client' in grant ? grant.client : undefined);
}

export function createAiConnections(db: Database.Database, getKey: () => Uint8Array | null,
  copilot: CopilotTransport = createCopilotTransport()) {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_connections (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, ciphertext TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_claude_operator_limit (app TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_connection_host (singleton INTEGER PRIMARY KEY CHECK(singleton=1), host TEXT NOT NULL);`);
  const host = () => {
    db.prepare('INSERT OR IGNORE INTO ai_connection_host VALUES(1, ?)').run('urn:uuid:' + randomUUID());
    return (db.prepare('SELECT host FROM ai_connection_host').get() as { host: string }).host;
  };
  const key = () => {
    const value = getKey();
    if (!value) throw new RpcError('locked', 'Unlock the server to manage AI connections.', 423);
    return value;
  };
  const decode = ({ id, revision, ciphertext }: Row): Account => ({
    ...JSON.parse(decryptSync(ciphertext, key(), 'ai_connections:' + id)) as Stored, id, revision,
  });
  const read = (id: string): Account => {
    if (typeof id !== 'string') return changed();
    const row = db.prepare('SELECT * FROM ai_connections WHERE id = ?').get(id) as Row | undefined;
    return row ? decode(row) : changed();
  };
  const save = (id: string, data: Stored, revision?: number) => {
    const encrypted = encryptSync(JSON.stringify(data), key(), 'ai_connections:' + id);
    if (revision === undefined) db.prepare('INSERT INTO ai_connections VALUES(?, 1, ?)').run(id, encrypted);
    else if (!db.prepare('UPDATE ai_connections SET ciphertext=?, revision=revision+1 WHERE id=? AND revision=?')
      .run(encrypted, id, revision).changes) changed();
    return read(id);
  };
  const list = () => (db.prepare('SELECT * FROM ai_connections ORDER BY rowid').all() as Row[]).map(decode);
  const renewals = new Map<string, Promise<Account>>();
  // Claude's monthly operator cap covers every customer on this app. Store
  // it separately so concurrent token rotations cannot overwrite the pause.
  const appKey = (client: string) => createHash('sha256').update(client).digest('hex');
  const operatorLimit = (a: Account): number | undefined => {
    if (a.grant.provider !== 'claude') return;
    const row = db.prepare('SELECT until_ms FROM ai_claude_operator_limit WHERE app=?')
      .get(appKey(a.grant.client)) as { until_ms: number } | undefined;
    return row && row.until_ms > Date.now() ? row.until_ms : undefined;
  };
  const status = (a: Account): AiAccount['status'] => {
    if ((a.grant.provider === 'copilot' && !copilot.available())
      || (isPlatformGrant(a.grant) && platformUnavailable(a.grant))) return 'unavailable';
    // Never replay a single-use refresh after an interrupted rotation.
    if (a.rotating && !renewals.has(a.id)) return 'reconnect';
    const state = grantStatus(a);
    return state === 'connected' && operatorLimit(a) ? 'limited' : state;
  };
  const view = (uses: Uses): AiAccountResult => {
    const saved = list();
    return {
      accounts: saved.map(a => {
        const state = status(a);
        const until = state === 'limited' && grantStatus(a) === 'connected' ? operatorLimit(a) : undefined;
        return { id: a.id, label: a.label, provider: a.grant.provider, uses: uses(a.id), status: state,
          ...(a.grant.provider === 'openrouter' ? { key_usage_available: true as const } : {}),
          ...(until ? { retry_at: until, operator_limited: true as const }
            : state === 'limited' && a.retry_at ? { retry_at: a.retry_at } : {}) };
      }),
      providers: AI_ACCOUNT_PROVIDERS.map(provider => {
        if (isPlatformAiProvider(provider)) {
          const setup = platformSetup(provider);
          if (setup.profiles) setup.profiles = setup.profiles.filter(id =>
            !saved.some(a => a.grant.provider === 'claude' && a.grant.profile === id));
          return setup;
        }
        return { provider,
          ...(needsRegistration(provider) && !registration(provider, saved) ? { needs_client_id: true } : {}),
          ...(provider === 'copilot' && !copilot.available() ? { unavailable: copilot.setup } : {}) };
      }),
    };
  };
  const check = (slot: Binding) => {
    const a = read(slot.ai_connection_id!);
    const endpoint = aiAccountEndpoint(a.grant.provider);
    if (slot.api_key || !slot.model?.trim() || slot.provider !== endpoint.provider || slot.base_url !== endpoint.base_url) {
      return reject('Choose the saved AI account’s own provider and endpoint.');
    }
    return a;
  };
  // Every slot shares this flight. No refresh can resurrect a deleted or
  // reauthorized record, even if it returns after an owner edit.
  const fresh = async (id: string, checkLimit: boolean): Promise<Account> => {
    const a = read(id);
    const state = status(a);
    if (state === 'unavailable') throw new LLMError('AI_LLM_UNAVAILABLE',
      isPlatformGrant(a.grant) ? platformUnavailable(a.grant) ?? missing : copilot.setup);
    if (state === 'reconnect') throw new LLMError('AI_LLM_UNAVAILABLE', missing, { status: 401 });
    if (checkLimit && state === 'limited') throw new LLMError('AI_LLM_UNAVAILABLE', operatorLimit(a)
      ? 'The Claude app operator reached its monthly spending limit.'
      : 'This account reached its usage limit. Review usage in AI/Models before resuming.', { status: 429 });
    const grant = a.grant;
    if (!('refresh' in grant) || !grant.refresh || !grant.expires || grant.expires > Date.now() + 60000) return a;
    if (a.renew_after && a.renew_after > Date.now()) {
      throw new LLMError('AI_LLM_UNAVAILABLE', 'The provider asked to delay renewal. Try again later.',
        { status: 429, retry_after_ms: a.renew_after - Date.now() });
    }
    const flight = renewals.get(id);
    if (flight) return flight;
    let revision = a.revision;
    const beforeSend = () => {
      if (closed) return changed();
      if (grant.provider === 'claude' || grant.provider === 'chutes') {
        // Persist this *before* the network call. A crash, stale owner edit,
        // or lost reply must not lead to reuse of an already rotated token.
        revision = save(id, { ...a, rotating: true }, revision).revision;
      }
    };
    const refresh = isPlatformGrant(grant) ? refreshPlatformGrant(grant, beforeSend)
      : grant.provider === 'chatgpt' ? refreshAiGrant(grant) : refreshDeviceGrant(grant);
    const task = refresh.then(grant => {
      const saved = save(id, { ...a, grant, rotating: undefined, renew_after: undefined }, revision);
      if (!hasPlanAccess(grant)) throw new LLMError('AI_LLM_UNAVAILABLE', missing);
      return saved;
    }).catch(error => {
      if (error instanceof RefreshDelayed) {
        save(id, { ...a, rotating: undefined, renew_after: error.until }, revision);
        throw new LLMError('AI_LLM_UNAVAILABLE', 'The provider asked to delay renewal. Try again later.',
          { status: 429, retry_after_ms: error.until - Date.now() });
      }
      if (error instanceof RefreshRejected) {
        // Retain the registration and verified identity for reauthorization.
        save(id, { ...a, grant: { ...grant, access: '', refresh: '' }, reconnect: true, rotating: undefined }, revision);
        throw new LLMError('AI_LLM_UNAVAILABLE', missing, { status: 401 });
      }
      throw new LLMError('AI_LLM_UNAVAILABLE', 'Could not renew access. Check the account in Connections.');
    }).finally(() => renewals.delete(id));
    renewals.set(id, task);
    return task;
  };
  const mark = (a: Account, patch: Partial<Stored>) => {
    try { save(a.id, { ...a, ...patch }, a.revision); } catch { /* never replace a newer account */ }
  };
  const unauthorized = (a: Account) => {
    const grant = a.grant;
    // A Claude access token may have expired or been replaced while the
    // customer is still linked. Renew on the next call, never replay a prompt.
    if (grant.provider === 'claude' && grant.refresh) mark(a, { grant: { ...grant, expires: Date.now() } });
    else mark(a, { reconnect: true });
  };
  let router: LLMAdapter | undefined;
  const complete: LLMAdapter['complete'] = async (slot, messages, options) => {
    let a: Account;
    try {
      a = await fresh(check(slot).id, true);
      if (a.revision !== read(a.id).revision || options.model !== slot.model) return changed();
      // A different customer can report the operator cap during token renewal.
      if (operatorLimit(a)) throw new LLMError('AI_LLM_UNAVAILABLE',
        'The Claude app operator reached its monthly spending limit.', { status: 429 });
    } catch (error) {
      if (error instanceof LLMError) throw error;
      throw new LLMError('AI_LLM_UNAVAILABLE', missing);
    }
    if (options.signal?.aborted) throw new LLMError('AI_TIMEOUT', 'LLM call was cancelled');
    const { ai_connection_id: _reference, ...fields } = slot;
    try {
      const call = a.grant.provider === 'chatgpt' ? completeChatGpt
        : a.grant.provider === 'copilot' ? copilot.complete
        : a.grant.provider === 'gemini' ? createGoogleAdapter({ project: a.grant.project }).complete
        : a.grant.provider === 'claude' ? createAnthropicAdapter('linked-billing').complete
        : (router ??= createOpenAIAdapter('openai-compatible')).complete;
      return await call({ ...fields, api_key: a.grant.access }, messages, options);
    } catch (error) {
      if (!(error instanceof LLMError)) throw new LLMError('AI_LLM_UNAVAILABLE', 'Could not reach the selected AI account.');
      const code = error.details?.status;
      if (code === 401 || error.details?.grant_disabled) unauthorized(a);
      if (a.grant.provider === 'claude' && error.details?.operator_limit === true) {
        const now = new Date(Date.now());
        const until = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
        db.prepare('INSERT OR REPLACE INTO ai_claude_operator_limit (app, until_ms) VALUES (?,?)')
          .run(appKey(a.grant.client), until);
      }
      if (error.details?.account_limit === true || code === 402) {
        const wait = error.details?.retry_after_ms;
        mark(a, { limited: true, retry_at: typeof wait === 'number' ? Date.now() + wait : undefined });
      }
      // Keep the selected account on refusal and keep provider secrets out of diagnostics.
      throw new LLMError(error.code, error.message.replaceAll(a.grant.access, '[redacted]'), error.details);
    }
  };
  const getAccountData = async (a: Account, url: string) => {
    const response = await aiFetch(url, { headers: {
      authorization: 'Bearer ' + a.grant.access,
      ...(a.grant.provider === 'gemini' ? { 'x-goog-user-project': a.grant.project } : {}),
      ...(a.grant.provider === 'claude' ? { 'anthropic-version': '2026-10-21' } : {}),
    } });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) unauthorized(a);
      return reject('Could not read provider data. Check the account in Connections or try again later.');
    }
    const body = await readBoundedProviderJson(response, 16 * 1024 * 1024) as Record<string, unknown>;
    if (read(a.id).revision !== a.revision) return changed();
    return body;
  };
  const models = async (id: string) => {
    const a = await fresh(id, false);
    if (a.grant.provider === 'copilot') {
      const results = await copilot.models(a.grant.access).catch(error => {
        if (error instanceof LLMError && error.details?.status === 401) mark(a, { reconnect: true });
        return reject('Could not list Copilot models. Check your GitHub account and Copilot access.');
      });
      if (read(id).revision !== a.revision) return changed();
      return results;
    }
    const provider = a.grant.provider;
    const chat = provider === 'chatgpt';
    const base = aiAccountEndpoint(provider).base_url;
    const url = chat ? 'https://api.openai.com/v1/models'
      : provider === 'claude' ? 'https://api.anthropic.com/v1/models?limit=1000'
      : provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'
      : base + '/models';
    const body = await getAccountData(a, url);
    const rows = chat || provider === 'gemini' ? body.models : body.data;
    if (!Array.isArray(rows)) return reject('The provider did not send a model list.');
    return rows.flatMap(row => {
      if (!row || (chat && row.visibility !== 'list')) return [];
      const architecture = row.architecture ?? row;
      if (['input_modalities', 'output_modalities'].some(k => Array.isArray(architecture[k])
        && !architecture[k].includes('text'))) return [];
      if (provider === 'gemini' && (!Array.isArray(row.supportedGenerationMethods)
        || !row.supportedGenerationMethods.includes('generateContent')
        || typeof row.name !== 'string' || !/^models\/[\w.-]+$/.test(row.name))) return [];
      if (a.grant.provider === 'huggingface' && Array.isArray(row.providers)
        && !row.providers.some((p: {status?: string}) => p && (!p.status || p.status === 'live'))) return [];
      const slug = provider === 'gemini' ? row.name.slice(7) : chat ? row.slug : row.id;
      const name = provider === 'gemini' ? row.displayName : chat || provider === 'claude' ? row.display_name : row.name;
      return typeof slug === 'string' && slug.length > 0 && slug.length < 300
        ? [{ id: slug, name: typeof name === 'string' ? name.slice(0, 200) : slug }] : [];
    }).slice(0, 2500);
  };

  let starting = 0, closed = false;
  const attempts = new Map<string, {
    flow: AiAttempt | DeviceAttempt; owner: object; timer: NodeJS.Timeout;
    previous?: { id: string; revision: number; subject: string }; polling?: boolean;
  }>();
  const cancel = (id: string) => {
    const current = attempts.get(id);
    if (!current) return;
    clearTimeout(current.timer);
    if ('close' in current.flow) current.flow.close();
    attempts.delete(id);
  };
  const request = async (args: AiAccountRequest, owner: object, uses: Uses): Promise<AiAccountResult> => {
    if (closed) return changed();
    key();
    switch (args?.action) {
      case 'list': return view(uses);
      case 'start': {
        const provider = args.provider;
        if (!AI_ACCOUNT_PROVIDERS.includes(provider)) return reject('Choose a supported AI provider.');
        if (provider === 'copilot' && !copilot.available()) return reject(copilot.setup);
        if (starting + attempts.size >= 6) return reject('Finish a pending sign-in before starting another.');
        const previous = args.account_id === undefined ? undefined : read(args.account_id);
        if (previous && (previous.grant.provider !== provider || !('subject' in previous.grant))) return changed();
        let client = '';
        if (needsRegistration(provider)) {
          client = registration(provider, list()) || (typeof args.client_id === 'string' ? args.client_id.trim() : '');
          if (!/^[a-zA-Z0-9_.:-]{3,256}$/.test(client)) return reject('Enter the public OAuth client ID for this provider.');
        }
        const platform = isPlatformAiProvider(provider) ? platformRegistration(provider, args,
          previous && isPlatformGrant(previous.grant) ? previous.grant : undefined) : undefined;
        if (platform?.provider === 'claude' && list().some(a => a.grant.provider === 'claude'
          && a.grant.profile === platform.profile)) return reject('This Claude customer profile already has a connection.');
        const identity = previous && 'subject' in previous.grant
          ? { id: previous.id, revision: previous.revision, subject: previous.grant.subject } : undefined;
        let flow: AiAttempt | DeviceAttempt;
        ++starting;
        try {
          flow = isDeviceAiProvider(provider) ? await startDeviceSignIn(provider, client)
            : await listenForAiConsent(provider, host(), identity && previous?.grant.provider === 'chatgpt'
              ? { ...identity, client: previous.grant.client, requestPermission: !hasPlanAccess(previous.grant) }
              : undefined, client, platform);
        } finally { --starting; }
        if (closed) {
          if ('close' in flow) flow.close();
          return changed();
        }
        const attempt = randomUUID();
        const timer = setTimeout(() => cancel(attempt), 'lifetime' in flow ? flow.lifetime : 5 * 60_000);
        timer.unref();
        attempts.set(attempt, { flow, timer, owner, previous: identity });
        return { attempt, authorize_url: flow.url,
          ...('userCode' in flow ? { user_code: flow.userCode, poll_after_ms: flow.delay() } : {}) };
      }
      case 'poll':
      case 'cancel': {
        const pending = attempts.get(args.attempt);
        if (!pending || pending.owner !== owner) return reject('This sign-in expired. Start again in this window.');
        const { flow, previous } = pending;
        if (args.action === 'cancel') { cancel(args.attempt); return {}; }
        if (pending.polling || (!('poll' in flow) && !flow.result)) return { pending: true };
        pending.polling = true;
        let grant: AiGrant | undefined;
        try {
          grant = 'poll' in flow ? await flow.poll() : await exchangeAiCode(flow);
        } catch (error) {
          cancel(args.attempt);
          throw error;
        } finally { pending.polling = false; }
        if (attempts.get(args.attempt) !== pending) {
          if (grant?.provider === 'claude') await revokePlatformGrant(grant).catch(() => false);
          return changed();
        }
        if (!grant) return { pending: true, ...('poll' in flow ? { poll_after_ms: flow.delay() } : {}) };
        cancel(args.attempt);
        if (previous && (!('subject' in grant) || previous.subject !== grant.subject)) {
          return reject('Sign in with the original account or connect another account separately.');
        }
        if (!previous && grant.provider === 'chatgpt' && list().some(a => a.grant.provider === 'chatgpt'
          && a.grant.client === grant.client)) return reject('That registration is already saved. Choose its account or reconnect it.');
        if (!previous && 'name' in grant && list().some(a => a.grant.provider === grant.provider
          && 'subject' in a.grant && a.grant.subject === grant.subject
          && (grant.provider !== 'gemini' || (a.grant.provider === 'gemini' && a.grant.project === grant.project)))) {
          return reject('This account is already connected. Choose it from saved accounts or reconnect it.');
        }
        const id = previous?.id ?? randomUUID();
        const name = grant.provider === 'chatgpt' ? grant.email : 'name' in grant ? grant.name : undefined;
        const label = (name || AI_ACCOUNT_NAMES[grant.provider]) + ' · ' + id.slice(0, 8);
        save(id, { grant, label }, previous?.revision);
        return { id, ...view(uses), ...(!hasPlanAccess(grant)
          ? { notice: 'ChatGPT is connected. Reconnect to allow plan usage or choose an API key.' } : {}) };
      }
      case 'balance': {
        const a = await fresh(args.id, false);
        if (a.grant.provider === 'openrouter') {
          // The OAuth-issued inference key can read its own /key metadata.
          // Never request organization-wide credits or return key identifiers.
          const body = await getAccountData(a, 'https://openrouter.ai/api/v1/key');
          const data = body.data;
          if (!data || typeof data !== 'object' || !('usage_daily' in data) || typeof data.usage_daily !== 'number'
            || !Number.isFinite(data.usage_daily) || data.usage_daily < 0) return reject('OpenRouter did not report valid key usage.');
          const remaining = 'limit_remaining' in data ? data.limit_remaining : undefined;
          const reset = 'limit_reset' in data ? data.limit_reset : undefined;
          // A workspace or member budget may be the effective limit. Its
          // rollover does not reset this key's independent credit allowance.
          const budgets: unknown[] = 'budgets' in data && Array.isArray(data.budgets) ? [...data.budgets] : [];
          if ('effective_budget' in data) budgets.push(data.effective_budget);
          const cap = budgets.find(b => b && typeof b === 'object' && 'scope' in b && b.scope === 'key_limit');
          const resetAt = cap && typeof cap === 'object' && 'resets_at' in cap && typeof cap.resets_at === 'string'
            ? Date.parse(cap.resets_at) : NaN;
          return { router_usage: { daily: data.usage_daily,
            ...(Number.isFinite(resetAt) ? { reset_at: resetAt } : {}),
            ...(typeof remaining === 'number' && Number.isFinite(remaining) && remaining >= 0 ? { remaining } : {}),
            ...(reset === 'daily' || reset === 'weekly' || reset === 'monthly' ? { reset } : {}) } };
        }
        if (a.grant.provider !== 'poe') return reject('This provider does not report a balance.');
        const data = await getAccountData(a, 'https://api.poe.com/usage/current_balance');
        const points = data.current_point_balance;
        if (typeof points !== 'number' || !Number.isSafeInteger(points) || points < 0) return reject('Poe did not report a valid balance.');
        return { points };
      }
      case 'models': return { models: await models(args.id) };
      case 'resume': {
        const a = read(args.id);
        // A stale or older client's single-account action must never lift an app-wide pause.
        if (args.operator_limited === true) {
          if (a.grant.provider !== 'claude' || grantStatus(a) !== 'connected' || !operatorLimit(a)) return changed();
          db.prepare('DELETE FROM ai_claude_operator_limit WHERE app=?').run(appKey(a.grant.client));
        } else if (grantStatus(a) === 'limited') {
          save(a.id, { ...a, limited: false, retry_at: undefined }, a.revision);
        } else if (operatorLimit(a)) return changed();
        return view(uses);
      }
      case 'disconnect': {
        const a = read(args.id);
        if (JSON.stringify(uses(a.id)) !== JSON.stringify(args.uses)) return changed();
        db.prepare('DELETE FROM ai_connections WHERE id = ?').run(a.id);
        let notice: string | undefined;
        if (isPlatformGrant(a.grant)) {
          const revoked = await revokePlatformGrant(a.grant).catch(() => false);
          if (!revoked) notice = a.grant.provider === 'gemini'
            ? 'Removed from Recued. You can revoke this app in your Google account.'
            : a.grant.provider === 'claude' ? 'Removed from Recued. Verify unlinking in Claude Platform → Linked platforms.'
            : 'Removed from Recued. Revoke the app in Chutes settings.';
        } else if (a.grant.provider !== 'chatgpt') {
          const action = isDeviceAiProvider(a.grant.provider) ? 'Revoke app access' : 'Revoke the generated key';
          notice = 'Account removed here. ' + action + ' in ' + AI_ACCOUNT_NAMES[a.grant.provider] + ' settings.';
        } else if (!await revokeAiGrant(a.grant).catch(() => false)) {
          notice = 'Account removed here. Remote sign-out could not be confirmed. Disconnect Recued in ChatGPT settings.';
        }
        return { ...view(uses), notice };
      }
      default: return reject('Unknown AI account action.');
    }
  };
  return {
    request, complete, check,
    labelFor(id: string): string | undefined {
      try { return read(id).label; } catch { return undefined; }
    },
    statusFor(id: string): AiAccount['status'] {
      try { return status(read(id)); } catch { return 'reconnect'; }
    },
    close() { closed = true; for (const id of attempts.keys()) cancel(id); },
  };
}
export type AiConnections = ReturnType<typeof createAiConnections>;
