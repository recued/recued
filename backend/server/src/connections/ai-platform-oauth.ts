/** OAuth apps operated by the Recued server owner. Only the public billing
 * selection crosses the pairing boundary. Read app secrets at exchange time
 * so a rotated credential never needs to be copied into each saved account. */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import {
  type AiAccountRequest, type AiProviderSetup, type PlatformAiProvider, type AiAccountProvider,
  isPlatformAiProvider,
} from '@recued/contracts';
import { readBoundedProviderJson } from '@recued/llm';
import { aiFetch, bad, RefreshDelayed, RefreshRejected, token } from './ai-oauth-http.js';

type Json = Record<string, unknown>;
type Binding = { provider: 'chutes' } | { provider: 'gemini'; project: string } | { provider: 'claude'; profile: string };
export type PlatformRegistration = Binding & { client: string };
export type PlatformGrant = PlatformRegistration & {
  subject: string; name: string; access: string; expires: number; refresh: string; refreshExpires?: number;
};
export const isPlatformGrant = (grant: { provider: AiAccountProvider }): grant is PlatformGrant =>
  isPlatformAiProvider(grant.provider);

const cloudScope = 'https://www.googleapis.com/auth/cloud-platform';
const claudeAuth = 'https://auth.claude.com/v1/oauth/';
const googleAuth = 'https://oauth2.googleapis.com/';
const chutesAuth = 'https://api.chutes.ai/idp/';
const env = (name: string) => process.env['RECUED_' + name]?.trim() ?? '';
const clientId = (provider: PlatformAiProvider) => env(provider.toUpperCase() + '_CLIENT_ID');
const projectId = (v: string) => /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(v);
export const chutesPort = () => Number(env('CHUTES_CALLBACK_PORT') || '43827');

export function platformSetup(provider: PlatformAiProvider): AiProviderSetup {
  const client = clientId(provider);
  const configured = /^[A-Za-z0-9_.:-]{3,256}$/.test(client);
  if (provider === 'chutes') {
    const port = chutesPort();
    if (!configured || !env('CHUTES_CLIENT_SECRET') || !Number.isInteger(port) || port < 1024 || port > 65535) {
      return { provider, unavailable: 'Set RECUED_CHUTES_CLIENT_ID and RECUED_CHUTES_CLIENT_SECRET on the server. Register http://localhost:' +
        (Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 43827) + '/auth/callback with Chutes.' };
    }
    return { provider };
  }
  if (provider === 'gemini') {
    const project = env('GEMINI_PROJECT_ID');
    if (!configured || !env('GEMINI_CLIENT_SECRET') || (project && !projectId(project))) {
      return { provider, unavailable: 'Configure a Google Desktop app with RECUED_GEMINI_CLIENT_ID and RECUED_GEMINI_CLIENT_SECRET on the server. Check the Gemini project ID.' };
    }
    return { provider, ...(project ? { project_id: project } : {}) };
  }
  const profiles = [...new Set(env('CLAUDE_PROFILE_IDS').split(',').map(id => id.trim()))];
  const path = env('CLAUDE_ASSERTION_FILE');
  if (!configured || !isAbsolute(path) || !existsSync(path) || !profiles.every(id => /^uprof_[a-zA-Z0-9_-]{1,128}$/.test(id))) {
    return { provider, unavailable: 'Set up Claude Platform Linked billing with offline access. Configure RECUED_CLAUDE_CLIENT_ID, RECUED_CLAUDE_PROFILE_IDS and RECUED_CLAUDE_ASSERTION_FILE on the server.' };
  }
  return { provider, profiles };
}

export function platformRegistration(provider: PlatformAiProvider, args: Extract<AiAccountRequest, { action: 'start' }>,
  previous?: PlatformGrant): PlatformRegistration {
  const setup = platformSetup(provider);
  if (setup.unavailable) return bad(setup.unavailable);
  const client = clientId(provider);
  if (provider === 'gemini') {
    const project = previous?.provider === 'gemini' ? previous.project : setup.project_id ?? args.project_id;
    if (typeof project !== 'string' || !projectId(project) || (setup.project_id && project !== setup.project_id)
      || (args.project_id !== undefined && args.project_id !== project)) {
      return bad('Choose a valid Google Cloud project. Connect separately to change billing projects.');
    }
    return { provider, client, project };
  }
  if (provider === 'claude') {
    if (previous) return bad('Unlink the old Claude connection before linking the organization again.');
    const profile = args.profile_id;
    if (!profile || !setup.profiles?.includes(profile)) return bad('Choose a configured Claude customer profile.');
    return { provider, client, profile };
  }
  return { provider, client };
}

export function platformUnavailable(grant: PlatformGrant): string | undefined {
  const setup = platformSetup(grant.provider);
  if (setup.unavailable) return setup.unavailable;
  if (clientId(grant.provider) !== grant.client
    || (grant.provider === 'gemini' && setup.project_id && grant.project !== setup.project_id)
    || (grant.provider === 'claude' && !setup.profiles?.includes(grant.profile))) {
    return 'The server’s AI app or billing configuration changed. Check this connection before using it.';
  }
  return;
}

async function clientAuth(reg: PlatformRegistration): Promise<Record<string, string>> {
  if (clientId(reg.provider) !== reg.client) return bad('The OAuth registration changed. Check the server setup.');
  if (reg.provider !== 'claude') {
    return { client_id: reg.client, client_secret: token(env(reg.provider.toUpperCase() + '_CLIENT_SECRET')) };
  }
  // The deployment's identity provider rotates this file. Never take a file
  // path, JWT, token endpoint or signing key from an RPC request.
  const path = env('CLAUDE_ASSERTION_FILE');
  const assertion = isAbsolute(path) ? (await readFile(path, 'utf8').catch(() => '')).trim() : '';
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(assertion)) return bad('Check the Claude server identity assertion file.');
  return { client_id: reg.client, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    client_assertion: token(assertion) };
}

const post = (url: string, fields: Record<string, string>) => aiFetch(url, {
  method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams(fields),
});
async function response(res: Response, renewing = false): Promise<Json> {
  const data = await readBoundedProviderJson(res, 1024 * 1024) as Json;
  if (!res.ok || data.error) {
    if (renewing && data.error === 'invalid_grant') throw new RefreshRejected();
    if (data.error === 'invalid_grant') return bad('Access was not authorized. Check the account and connect again.');
    if (data.error === 'user_profile_already_linked') return bad('This Claude profile or organization is already linked.');
    return bad('The provider declined authorization. Check the OAuth app, permissions and callback address.');
  }
  return data;
}

export async function authorizePlatform(reg: PlatformRegistration, redirect: string, state: string, challenge: string) {
  const params = { response_type: 'code', client_id: reg.client, redirect_uri: redirect, state,
    code_challenge: challenge, code_challenge_method: 'S256' };
  if (reg.provider === 'claude') {
    const pushed = await response(await post(claudeAuth + 'par', {
      ...params, ...await clientAuth(reg), connection_type: 'organization_shared', connection_auth_target: 'platform',
      user_profile_id: reg.profile, scope: 'billing:attribution offline_access',
    }));
    return 'https://auth.claude.com/oauth/authorize?' + new URLSearchParams({
      client_id: reg.client, request_uri: token(pushed.request_uri),
    });
  }
  if (reg.provider === 'gemini') return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    ...params, scope: 'openid email ' + cloudScope, access_type: 'offline', prompt: 'select_account consent',
  });
  return chutesAuth + 'authorize?' + new URLSearchParams({ ...params, scope: 'openid profile chutes:invoke' });
}

const tokenUrl = (provider: PlatformAiProvider) =>
  (provider === 'claude' ? claudeAuth : provider === 'gemini' ? googleAuth : chutesAuth) + 'token';

function credentials(provider: PlatformAiProvider, data: Json, old?: PlatformGrant) {
  if (String(data.token_type).toLowerCase() !== 'bearer' || typeof data.expires_in !== 'number'
    || !Number.isFinite(data.expires_in) || data.expires_in <= 0) return bad('Invalid OAuth token lifetime or type.');
  const scopes = typeof data.scope === 'string' ? data.scope.split(/\s+/) : [];
  const required = provider === 'claude' ? 'workspace:inference' : provider === 'gemini' ? cloudScope : 'chutes:invoke';
  if ((data.scope !== undefined || provider === 'claude') && !scopes.includes(required)) {
    return bad('Model access was not authorized. Check the permissions on this app.');
  }
  if (!data.refresh_token && (!old || provider !== 'gemini')) return bad('Offline access was not authorized. Check the OAuth app and reconnect.');
  const refresh = token(data.refresh_token ?? old?.refresh);
  if (old && provider !== 'gemini' && refresh === old.refresh) return bad('The provider did not rotate the refresh token.');
  const ttl = data.refresh_token_expires_in;
  return { access: token(data.access_token), refresh, expires: Date.now() + data.expires_in * 1000,
    refreshExpires: typeof ttl === 'number' ? Date.now() + ttl * 1000 : old?.refreshExpires };
}

export async function exchangePlatformCode(reg: PlatformRegistration, code: string, verifier: string, redirect: string): Promise<PlatformGrant> {
  const data = await response(await post(tokenUrl(reg.provider), {
    ...await clientAuth(reg), grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier,
  }));
  const auth = credentials(reg.provider, data);
  if (reg.provider === 'claude') {
    const connection = token(data.connection_id);
    if (!/^ocon_[a-zA-Z0-9_-]+$/.test(connection)) return bad('Claude did not return a valid billing connection.');
    return { ...reg, ...auth, subject: connection, name: 'Claude Platform · ' + reg.profile };
  }
  const google = reg.provider === 'gemini';
  const who = await response(await aiFetch(google ? 'https://openidconnect.googleapis.com/v1/userinfo' : chutesAuth + 'userinfo',
    { headers: { authorization: 'Bearer ' + auth.access } }));
  const subject = token(who.sub);
  const label = google ? who.email_verified === true && who.email : who.username;
  const name = (typeof label === 'string' && label.trim() ? label.trim() : subject).slice(0, 120);
  return { ...reg, ...auth, subject, name: google ? name + ' · ' + reg.project : name };
}

export async function refreshPlatformGrant(grant: PlatformGrant, beforeSend: () => void): Promise<PlatformGrant> {
  const auth = await clientAuth(grant);
  beforeSend();
  const res = await post(tokenUrl(grant.provider), {
    ...auth, grant_type: 'refresh_token', refresh_token: grant.refresh,
  });
  // A rate-limit refusal has not consumed the refresh token. An ambiguous
  // network failure must leave the rotation marker in place.
  if (res.status === 429) {
    await res.body?.cancel();
    throw new RefreshDelayed(res);
  }
  const data = await response(res, true);
  if (grant.provider === 'claude' && data.connection_id !== undefined && data.connection_id !== grant.subject) {
    return bad('The Claude billing connection changed.');
  }
  return { ...grant, ...credentials(grant.provider, data, grant) };
}

export async function revokePlatformGrant(grant: PlatformGrant): Promise<boolean> {
  // Google's endpoint revokes the project's entire authorization. Leave
  // revocation to the owner in their Google account.
  if (grant.provider === 'gemini') return false;
  const res = grant.provider === 'claude'
    ? await post(claudeAuth + 'revoke', { ...await clientAuth(grant), connection_id: grant.subject })
    : await post(chutesAuth + 'token/revoke', { token: grant.refresh, token_type_hint: 'refresh_token' });
  await res.body?.cancel();
  return res.ok;
}
