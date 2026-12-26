/** Browser consent for providers that return to a loopback address. The owner RPC starts and
 * finishes the attempt. A loopback GET alone can never install a credential. */
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { RpcError, type DeviceAiProvider, type PlatformAiProvider } from '@recued/contracts';
import { readBoundedProviderJson } from '@recued/llm';
import { aiFetch, bad, RefreshDelayed, RefreshRejected, token } from './ai-oauth-http.js';
import { authorizePlatform, chutesPort, exchangePlatformCode, type PlatformGrant, type PlatformRegistration } from './ai-platform-oauth.js';

const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const permission = 'chatgpt.tokens.use.direct';
const initialClient = 'dynamic_agent_client';
const random = () => randomBytes(32).toString('base64url');
export interface DeviceGrant {
  provider: DeviceAiProvider;
  client: string;
  subject: string;
  name: string;
  access: string;
  refresh?: string;
  expires?: number;
}
export type AiGrant = DeviceGrant | PlatformGrant | { provider: 'poe'; client: string; access: string; expires?: number } | {
  provider: 'chatgpt'; client: string; subject: string; email?: string;
  access: string; refresh: string; expires: number; scopes: string[];
} | { provider: 'openrouter'; access: string };
type ChatGrant = Extract<AiGrant, { provider: 'chatgpt' }>;
export type OAuthReturn = { code: string; client: string } | { error: string };
export interface AiAttempt {
  provider: 'chatgpt' | 'openrouter' | 'poe' | PlatformAiProvider;
  platform?: PlatformRegistration;
  url: string;
  verifier: string;
  nonce: string;
  redirect: string;
  previous?: { id: string; client: string; subject: string; revision: number; requestPermission: boolean };
  result?: OAuthReturn;
  close(): void;
}

export async function listenForAiConsent(provider: AiAttempt['provider'], host: string, previous?: AiAttempt['previous'],
  clientId?: string, platform?: PlatformRegistration): Promise<AiAttempt> {
  if (platform ? platform.provider !== provider : !['chatgpt', 'openrouter', 'poe'].includes(provider)) {
    return bad('Check the server OAuth registration.');
  }
  if (provider === 'poe' && !clientId) return bad('A Poe client ID is required.');
  const state = random();
  const verifier = random();
  const nonce = random();
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const path = provider === 'gemini' ? '/' : '/auth/callback';
  const attempt: AiAttempt = { provider, platform, previous, verifier, nonce, redirect: '', url: '',
    close() { server.close(); server.closeAllConnections(); } };
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 10000 }, (req, res) => {
    const done = (status: number, message: string) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'", Connection: 'close' });
      res.end(message);
    };
    if (req.method !== 'GET' || !req.url?.startsWith(path + '?') || req.headers.host !== new URL(attempt.redirect).host
      || attempt.result) return done(400, 'This sign-in is unavailable.');
    const query = new URLSearchParams(req.url.slice(path.length + 1));
    if (query.getAll('state').length !== 1 || query.get('state') !== state) return done(400, 'Invalid sign-in request.');
    const code = query.get('code');
    const client = platform?.client ?? (provider === 'poe' ? clientId! : query.get('client_id') ?? previous?.client ?? '');
    const issuerMismatch = provider === 'claude'
      ? query.getAll('iss').length !== 1 || query.get('iss') !== 'https://identity.anthropic.com/users'
      : provider === 'gemini' && query.has('iss') && (query.getAll('iss').length !== 1 || query.get('iss') !== 'https://accounts.google.com');
    if (issuerMismatch || query.has('error') || !code || query.getAll('code').length !== 1 || query.getAll('client_id').length > 1
      || (provider === 'chatgpt' && (!client || client === initialClient || (previous && previous.client !== client)))) {
      attempt.result = { error: 'Sign-in was cancelled or the registration did not match. Your existing settings were kept.' };
      done(400, 'Sign-in did not finish. Return to Recued.');
    } else {
      attempt.result = { code, client };
      done(200, 'Return to Recued to finish connecting your AI account. You can close this tab.');
    }
    server.close();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', error => reject(provider === 'chutes'
      ? new RpcError('bad_request', 'The Chutes callback port is busy. Finish the other sign-in or check RECUED_CHUTES_CALLBACK_PORT.', 400)
      : error));
    server.listen(provider === 'chutes' ? chutesPort() : 0, '127.0.0.1', () => { server.unref(); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') { attempt.close(); return bad('Cannot open the local sign-in callback.'); }
  const localhost = provider === 'poe' || provider === 'chutes';
  attempt.redirect = (localhost ? 'http://localhost:' : 'http://127.0.0.1:') + address.port + path;
  if (platform) {
    try { attempt.url = await authorizePlatform(platform, attempt.redirect, state, challenge); }
    catch (error) { attempt.close(); throw error; }
    return attempt;
  }
  const url = new URL(provider === 'chatgpt' ? issuer + '/api/accounts/authorize'
    : provider === 'poe' ? 'https://poe.com/oauth/authorize' : 'https://openrouter.ai/auth');
  url.search = new URLSearchParams({
    state, code_challenge: challenge, code_challenge_method: 'S256',
    ...(provider === 'chatgpt' ? {
      client_id: previous?.client ?? initialClient, ...(previous ? {} : { agent_name_hint: 'Recued' }),
      ...(previous?.requestPermission ? { prompt: 'consent' } : {}),
      ext_agent_host_id: host, response_type: 'code', redirect_uri: attempt.redirect, nonce,
      scope: 'openid profile email offline_access resource.invoke ' + permission, resource,
    } : provider === 'poe' ? {
      client_id: clientId!, redirect_uri: attempt.redirect, scope: 'apikey:create', response_type: 'code',
    } : { callback_url: attempt.redirect, key_label: 'Recued' }),
  }).toString();
  attempt.url = url.href;
  return attempt;
}

type Json = Record<string, unknown>;
const json = async (res: Response): Promise<Json> => {
  if (!res.ok) {
    await res.body?.cancel();
    return bad('The AI provider declined the request (HTTP ' + res.status + '). Please try connecting again.');
  }
  return await readBoundedProviderJson(res, 1024 * 1024) as Json;
};
const metadata = async (field: 'jwks_uri' | 'revocation_endpoint') => {
  const config = await json(await aiFetch(issuer + '/.well-known/openid-configuration'));
  const url = new URL(token(config[field]));
  if (config.issuer !== issuer || url.origin !== issuer || url.username || url.password) return bad('Could not verify the ChatGPT sign-in service.');
  return url.href;
};
const verifyIdentity = async (jwt: string, audience: string, nonce: string) => {
  const parts = jwt.split('.');
  const decode = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as Json;
  const failure = () => bad('Could not verify the ChatGPT account. Please sign in again.');
  if (parts.length !== 3) return failure();
  const header = decode(parts[0]!);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return failure();
  const { keys } = await json(await aiFetch(await metadata('jwks_uri')));
  const key = Array.isArray(keys) && keys.find(k => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256'));
  if (!key || !verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), createPublicKey({ key, format: 'jwk' }),
    Buffer.from(parts[2]!, 'base64url'))) return failure();
  const claims = decode(parts[1]!);
  const now = Date.now() / 1000;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== issuer || !aud.includes(audience) || (aud.length > 1 || claims.azp !== undefined) && claims.azp !== audience
    || typeof claims.exp !== 'number' || claims.exp <= now || (typeof claims.nbf === 'number' && claims.nbf > now)
    || claims.nonce !== nonce) return failure();
  return { subject: token(claims.sub), ...(typeof claims.email === 'string' ? { email: claims.email.slice(0, 180) } : {}) };
};
const terminalRefreshCodes = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired',
  'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);
async function tokens(client: string, grant: Record<string, string>) {
  const res = await aiFetch(issuer + '/api/accounts/oauth/token', {
    method: 'POST', body: new URLSearchParams({ client_id: client, resource, ...grant }),
  });
  if (res.ok || grant.grant_type !== 'refresh_token') return json(res);
  if (res.status === 429 || res.status >= 500) {
    await res.body?.cancel();
    throw new RefreshDelayed(res);
  }
  // invalid_client and transient errors must not erase a user's session.
  const data = await readBoundedProviderJson(res, 1024 * 1024) as { error?: string | { code?: string } };
  const code = typeof data?.error === 'string' ? data.error : data?.error?.code;
  if (code && terminalRefreshCodes.has(code)) throw new RefreshRejected();
  return bad('ChatGPT could not renew access. Check the client configuration.');
}
export const hasPlanAccess = (grant: AiGrant): boolean => grant.provider !== 'chatgpt'
  || (grant.scopes.includes(permission) && grant.scopes.includes('resource.invoke'));

function credentials(result: Json, old?: ChatGrant) {
  const scopes = result.scope === undefined && old ? old.scopes : String(result.scope ?? '').split(/\s+/);
  // A verified ID token can be returned without permission to use the plan.
  // Keep the account/client binding so the owner can opt in later.
  if (!scopes.includes(permission) || !scopes.includes('resource.invoke')) {
    return { access: '', refresh: result.refresh_token ? token(result.refresh_token) : '', expires: 0, scopes };
  }
  if (old && (!result.refresh_token || result.refresh_token === old.refresh)) throw new RefreshRejected();
  if (typeof result.expires_in !== 'number' || !Number.isFinite(result.expires_in) || result.expires_in <= 0 || String(result.token_type).toLowerCase() !== 'bearer') {
    return bad('ChatGPT returned an invalid access token.');
  }
  return { access: token(result.access_token), refresh: token(result.refresh_token),
    expires: Date.now() + result.expires_in * 1000, scopes };
}
export async function exchangeAiCode(attempt: AiAttempt): Promise<AiGrant> {
  const result = attempt.result;
  if (!result || 'error' in result) return bad(result?.error ?? 'Sign-in has not finished.');
  const { code, client } = result;
  if (attempt.platform) return exchangePlatformCode(attempt.platform, code, attempt.verifier, attempt.redirect);
  if (attempt.provider === 'poe') {
    const body = await json(await aiFetch('https://api.poe.com/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: client, grant_type: 'authorization_code', code,
        code_verifier: attempt.verifier, redirect_uri: attempt.redirect }),
    }));
    const lifetime = body.api_key_expires_in;
    if (lifetime != null && (typeof lifetime !== 'number' || !Number.isFinite(lifetime) || lifetime <= 0)) {
      return bad('Poe returned an invalid key lifetime.');
    }
    return { provider: 'poe', client, access: token(body.api_key),
      ...(typeof lifetime === 'number' ? { expires: Date.now() + lifetime * 1000 } : {}) };
  }
  if (attempt.provider === 'openrouter') {
    const body = await json(await aiFetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: attempt.verifier, code_challenge_method: 'S256' }),
    }));
    return { provider: 'openrouter', access: token(body.key) };
  }
  const response = await tokens(client, { grant_type: 'authorization_code', code, code_verifier: attempt.verifier, redirect_uri: attempt.redirect });
  const who = await verifyIdentity(token(response.id_token), client, attempt.nonce);
  if (attempt.previous && who.subject !== attempt.previous.subject) return bad('This is a different ChatGPT account. Connect it separately.');
  return { provider: 'chatgpt', client, ...who, ...credentials(response) };
}
export async function refreshAiGrant(old: ChatGrant): Promise<ChatGrant> {
  const response = await tokens(old.client, { grant_type: 'refresh_token', refresh_token: old.refresh });
  return { ...old, ...credentials(response, old) };
}
export async function revokeAiGrant(grant: ChatGrant): Promise<boolean> {
  if (!grant.refresh) return false;
  const response = await aiFetch(await metadata('revocation_endpoint'), {
    method: 'POST', body: new URLSearchParams({ client_id: grant.client, token: grant.refresh, token_type_hint: 'refresh_token' }),
  });
  await response.body?.cancel();
  return response.ok;
}
