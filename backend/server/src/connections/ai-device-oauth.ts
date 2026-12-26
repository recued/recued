/** Public OAuth device clients. Only the human-readable code is sent to the
 * paired browser. Poll timing, token exchange and identity binding live here. */
import { RpcError, type DeviceAiProvider } from '@recued/contracts';
import { readBoundedProviderJson } from '@recued/llm';
import type { DeviceGrant } from './ai-oauth.js';
import { aiFetch, RefreshDelayed, RefreshRejected, token } from './ai-oauth-http.js';

const endpoints = {
  huggingface: {
    start: 'https://huggingface.co/oauth/device', exchange: 'https://huggingface.co/oauth/token',
    user: 'https://huggingface.co/oauth/userinfo', origin: 'https://huggingface.co',
    scope: 'openid profile inference-api',
  },
  copilot: {
    start: 'https://github.com/login/device/code', exchange: 'https://github.com/login/oauth/access_token',
    user: 'https://api.github.com/user', origin: 'https://github.com',
    // Public profile only. No repository, organization or workflow scopes.
    scope: 'offline_access',
  },
};
type Json = Record<string, unknown>;
const fail = (message: string): never => { throw new RpcError('bad_request', message, 400); };
async function request(url: string, fields: Record<string, string>): Promise<Json> {
  const res = await aiFetch(url, {
    method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams(fields),
  });
  if (res.status >= 500 || res.status === 429) {
    await res.body?.cancel();
    if (fields.grant_type === 'refresh_token') throw new RefreshDelayed(res);
    return fail('The sign-in service is busy. Please try again later.');
  }
  const result = await readBoundedProviderJson(res, 1024 * 1024) as Json;
  if (!res.ok && !result.error) return fail('The sign-in service rejected the request. Check the OAuth client ID.');
  return result;
}

function credentials(provider: DeviceAiProvider, result: Json, old?: DeviceGrant) {
  if (result.error || typeof result.access_token !== 'string'
    || (result.token_type != null && String(result.token_type).toLowerCase() !== 'bearer')) {
    return fail('Access was not authorized. Reconnect this account.');
  }
  if (provider === 'huggingface' && typeof result.scope === 'string'
    && !result.scope.split(/\s+/).includes('inference-api')) {
    return fail('Model access was not authorized. Enable the inference-api scope for the Hugging Face app.');
  }
  const lifetime = result.expires_in;
  if (lifetime != null && (typeof lifetime !== 'number' || !Number.isFinite(lifetime) || lifetime <= 0)) {
    return fail('The provider did not send a valid access lifetime.');
  }
  // GitHub invalidates the old refresh token on each successful rotation.
  if (old && provider === 'copilot' && (!result.refresh_token || result.refresh_token === old.refresh)) {
    throw new RefreshRejected();
  }
  const refresh = result.refresh_token ?? old?.refresh;
  return { access: token(result.access_token), refresh: refresh ? token(refresh) : undefined,
    expires: typeof lifetime === 'number' ? Date.now() + lifetime * 1000 : undefined };
}

async function identity(provider: DeviceAiProvider, access: string) {
  const response = await aiFetch(endpoints[provider].user, { headers: {
    authorization: 'Bearer ' + access, accept: 'application/json', 'user-agent': 'Recued',
  } });
  if (!response.ok) {
    await response.body?.cancel();
    return fail('The provider could not verify this account. Sign in again.');
  }
  const data = await readBoundedProviderJson(response, 1024 * 1024) as Json;
  const subject = provider === 'copilot' && Number.isSafeInteger(data.id) ? String(data.id) : provider === 'huggingface' ? data.sub : null;
  const name = provider === 'copilot' ? data.login : data.preferred_username ?? data.name;
  return { subject: token(subject), name: (typeof name === 'string' && name.trim() ? name.trim() : token(subject)).slice(0, 120) };
}

export async function refreshDeviceGrant(grant: DeviceGrant): Promise<DeviceGrant> {
  if (!grant.refresh) return fail('Renewal was not authorized. Reconnect the account.');
  const result = await request(endpoints[grant.provider].exchange, {
    client_id: grant.client, grant_type: 'refresh_token', refresh_token: grant.refresh,
  });
  if (result.error === 'bad_refresh_token' || result.error === 'invalid_grant') throw new RefreshRejected();
  return { ...grant, ...credentials(grant.provider, result, grant) };
}

export async function startDeviceSignIn(provider: DeviceAiProvider, client: string) {
  const api = endpoints[provider];
  const result = await request(api.start, { client_id: client, scope: api.scope });
  if (result.error) return fail('Check that this OAuth app allows device sign-in and has the required permissions.');
  const url = new URL(token(result.verification_uri));
  if (url.origin !== api.origin || url.username || url.password || url.search || url.hash
    || (provider === 'copilot' && url.pathname !== '/login/device')) return fail('Unexpected device verification address.');
  const deviceCode = token(result.device_code);
  const userCode = token(result.user_code);
  if (userCode.length > 64 || typeof result.expires_in !== 'number' || result.expires_in <= 0) {
    return fail('The provider sent an invalid sign-in code.');
  }
  let interval = (typeof result.interval === 'number' && result.interval > 0 ? result.interval : 5) * 1000;
  const lifetime = Math.min(result.expires_in, 1800) * 1000;
  const expires = Date.now() + lifetime;
  let next = Date.now() + interval;
  return {
    provider, url: url.href, userCode, lifetime,
    delay: () => Math.max(0, next - Date.now()),
    async poll(): Promise<DeviceGrant | undefined> {
      if (Date.now() >= expires) return fail('The code expired. Start sign-in again.');
      if (Date.now() < next) return;
      next = Date.now() + interval;
      const value = await request(api.exchange, {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode, client_id: client,
      });
      if (value.error === 'authorization_pending' || value.error === 'slow_down') {
        if (value.error === 'slow_down') interval = Math.max(interval + 5000,
          typeof value.interval === 'number' ? value.interval * 1000 : 0);
        next = Date.now() + interval;
        return;
      }
      if (value.error === 'expired_token') return fail('The code expired. Start sign-in again.');
      if (value.error) return fail('Device sign-in was declined. Your saved accounts were kept.');
      const grant = credentials(provider, value);
      const who = await identity(provider, grant.access);
      return { provider, client, ...grant, ...who };
    },
  };
}
export type DeviceAttempt = Awaited<ReturnType<typeof startDeviceSignIn>>;
