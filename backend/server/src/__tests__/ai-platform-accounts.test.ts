import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { aiAccountEndpoint, isFreePoolSource, type AiAccountRequest, type PlatformAiProvider } from '@recued/contracts';
import { createDefaultRegistry, type LLMSlot } from '@recued/llm';
import { createLLMConfigManager } from '../llm-config.js';

const nativeFetch = globalThis.fetch;
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const source = (provider: PlatformAiProvider, id: string, model = 'small'): LLMSlot => ({
  ...aiAccountEndpoint(provider), model, ai_connection_id: id, api_key: '', supports_json: true, speed: 'fast',
});
const checkVerifier = (params: URLSearchParams, form: URLSearchParams) => {
  expect(params.get('code_challenge_method')).toBe('S256');
  expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(params.get('code_challenge'));
  expect(form.get('redirect_uri')).toBe(params.get('redirect_uri'));
};
async function callback(params: URLSearchParams, iss?: string) {
  const redirect = new URL(params.get('redirect_uri')!);
  redirect.searchParams.set('state', params.get('state')!);
  redirect.searchParams.set('code', 'approved');
  if (iss) redirect.searchParams.set('iss', iss);
  return (await nativeFetch(redirect)).status;
}
function fixture() {
  for (const key of ['GEMINI_CLIENT_ID', 'GEMINI_PROJECT_ID', 'CHUTES_CLIENT_ID', 'CLAUDE_CLIENT_ID']) {
    vi.stubEnv('RECUED_' + key, '');
  }
  const db = new Database(':memory:');
  const make = () => createLLMConfigManager(db, { getEncryptionKey: () => Buffer.alloc(32, 4) });
  const manager = make();
  const service = manager.aiConnections!;
  cleanup.push(() => { service.close(); db.close(); });
  const owner = {};
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const call = (args: AiAccountRequest) => service.request(args, owner, manager.aiAccountUses!);
  const adapters = createDefaultRegistry({ connected: service.complete });
  const complete = (slot: LLMSlot) => adapters(slot.provider).complete(slot, [{ role: 'user', content: 'Hello' }],
    { model: slot.model, thinking: true, timeout_ms: 3000, max_tokens: 64 });
  return { call, manager, make, complete, advance: (ms: number) => { now += ms; },
    rows: () => db.prepare('SELECT * FROM ai_connections').all() };
}
const pair = { token_type: 'Bearer', expires_in: 3600, refresh_token: 'private-refresh', access_token: 'private-access' };

describe('Server-registered AI accounts', () => {
  it('keeps app credentials server-side and refuses unconfigured flows even with an owner-supplied ID', async () => {
    const { call } = fixture();
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const list = await call({ action: 'list' });
    for (const provider of ['chutes', 'claude', 'gemini'] as const) {
      expect(list.providers?.find(p => p.provider === provider)?.unavailable).toBeTruthy();
      await expect(call({ action: 'start', provider, client_id: 'override' })).rejects.toThrow(/RECUED_/);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('pins Gemini list, slot and pool calls to one project and renews only the signed-in identity', async () => {
    const { call, complete, manager, rows, advance } = fixture();
    vi.stubEnv('RECUED_GEMINI_CLIENT_ID', 'desktop.apps.googleusercontent.com');
    vi.stubEnv('RECUED_GEMINI_CLIENT_SECRET', 'private-app-secret');
    const begin = { action: 'start' as const, provider: 'gemini' as const };
    await expect(call(begin)).rejects.toThrow(/project/);
    const start = await call({ ...begin, project_id: 'demo-billing' });
    const authorize = new URL(start.authorize_url!);
    expect(authorize.origin + authorize.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(authorize.searchParams.get('access_type')).toBe('offline');
    expect(authorize.searchParams.get('scope')).toContain('auth/cloud-platform');
    let params = authorize.searchParams;
    let subject = 'alice';
    let refreshes = 0;
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(init.redirect).toBe('error');
      const headers = new Headers(init.headers);
      if (url === 'https://oauth2.googleapis.com/token') {
        const form = init.body as URLSearchParams;
        expect(form.get('client_secret')).toBe('private-app-secret');
        if (form.get('grant_type') === 'refresh_token') {
          expect(form.get('refresh_token')).toBe('private-refresh');
          refreshes++;
          return Response.json({ access_token: 'private-rotated', token_type: 'Bearer', expires_in: 3600 });
        }
        checkVerifier(params, form);
        return Response.json({ ...pair, scope: params.get('scope') });
      }
      if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
        expect(headers.get('authorization')).toBe('Bearer private-access');
        return Response.json({ sub: subject, email: subject + '@example.org', email_verified: true });
      }
      expect(headers.get('x-goog-api-key')).toBeNull();
      expect(headers.get('x-goog-user-project')).toBe('demo-billing');
      if (url === 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000') {
        expect(headers.get('authorization')).toBe('Bearer private-access');
        return Response.json({ models: [
          { name: 'models/gemini-small', displayName: 'Small', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
        ] });
      }
      expect(headers.get('authorization')).toBe('Bearer private-rotated');
      expect(JSON.parse(String(init.body)).generationConfig.thinkingConfig.thinkingBudget).toBe(-1);
      seen.push(url);
      return Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1, totalTokenCount: 4 } });
    });
    expect(await callback(params, 'https://accounts.google.com')).toBe(200);
    const result = await call({ action: 'poll', attempt: start.attempt! });
    const id = result.id!;
    expect(result.accounts?.[0].label).toContain('alice@example.org · demo-billing');
    expect(JSON.stringify([start, result, rows()])).not.toContain('private-');
    expect(await call({ action: 'models', id })).toEqual({ models: [{ id: 'gemini-small', name: 'Small' }] });
    const fast = source('gemini', id, 'gemini-small');
    manager.setSlot1(fast);
    expect(() => manager.setSlot2({ ...fast, base_url: 'https://example.org' })).toThrow();
    await expect(complete(source('claude', id))).rejects.toThrow();
    advance(3570000);
    const large = source('gemini', id, 'gemini-large');
    expect(isFreePoolSource(large)).toBe(false);
    const results = await Promise.all([complete(manager.getConfig().slot_1!), complete(large)]);
    expect(results.map(r => r.usage.total_tokens)).toEqual([4, 4]);
    expect(refreshes).toBe(1);
    expect(seen).toEqual(['gemini-small', 'gemini-large'].map(m => 'https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent'));
    await expect(call({ ...begin, account_id: id, project_id: 'other-project' })).rejects.toThrow(/project/);
    const other = await call({ ...begin, account_id: id });
    params = new URL(other.authorize_url!).searchParams;
    subject = 'bob';
    await callback(params);
    await expect(call({ action: 'poll', attempt: other.attempt! })).rejects.toThrow(/original account/);
    vi.stubEnv('RECUED_GEMINI_PROJECT_ID', 'other-project');
    expect(manager.getConfig().slot_1?.ai_connection_status).toBe('unavailable');
    await expect(complete(fast)).rejects.toThrow(/configuration changed/);
    expect(seen).toHaveLength(2);
  });

  it('pushes a Claude billing approval, verifies the callback issuer and uses only that connection’s rotating credential', async () => {
    const { call, complete, advance, rows } = fixture();
    const dir = mkdtempSync(join(tmpdir(), 'recued-claude-test-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'assertion');
    writeFileSync(path, 'header.private-assertion.sig');
    vi.stubEnv('RECUED_CLAUDE_ASSERTION_FILE', path);
    vi.stubEnv('RECUED_CLAUDE_CLIENT_ID', 'clid_test');
    vi.stubEnv('RECUED_CLAUDE_PROFILE_IDS', 'uprof_alpha,uprof_beta');
    vi.stubEnv('ANTHROPIC_API_KEY', 'private-wrong-billing');
    let params!: URLSearchParams;
    let refreshes = 0, completions = 0;
    let revoked = '';
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      expect(headers.has('x-api-key')).toBe(false);
      if (url.startsWith('https://auth.claude.com/v1/oauth/')) {
        const form = init.body as URLSearchParams;
        expect(form.get('client_id')).toBe('clid_test');
        expect(form.get('client_assertion_type')).toBe('urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
        if (url.endsWith('/par')) {
          params = form;
          expect(Object.fromEntries(form)).toMatchObject({
            connection_type: 'organization_shared', connection_auth_target: 'platform', user_profile_id: 'uprof_alpha',
            client_assertion: 'header.private-assertion.sig', scope: 'billing:attribution offline_access',
          });
          return Response.json({ request_uri: 'urn:request:1', expires_in: 600 }, { status: 201 });
        }
        if (url.endsWith('/revoke')) {
          revoked = form.get('connection_id')!;
          expect(form.has('user_profile_id')).toBe(false);
          return new Response(null, { status: 204 });
        }
        expect(url).toBe('https://auth.claude.com/v1/oauth/token');
        if (form.get('grant_type') === 'refresh_token') {
          expect(form.has('scope')).toBe(false);
          expect(form.get('client_assertion')).toBe('header.private-rotated.sig');
          expect(form.get('refresh_token')).toBe(refreshes ? 'private-new-1' : pair.refresh_token);
          ++refreshes;
          return Response.json({ ...pair, access_token: 'private-token-' + refreshes, refresh_token: 'private-new-' + refreshes,
            scope: 'workspace:inference' });
        }
        checkVerifier(params, form);
        return Response.json({ ...pair, connection_id: 'ocon_authorized', scope: 'workspace:inference' });
      }
      expect(headers.has('anthropic-user-profile-id')).toBe(false);
      expect(headers.get('anthropic-version')).toBe('2026-10-21');
      if (url === 'https://api.anthropic.com/v1/models?limit=1000') {
        expect(headers.get('authorization')).toBe('Bearer private-access');
        return Response.json({ data: [{ id: 'claude-test', display_name: 'Claude test' }] });
      }
      expect(url).toBe('https://api.anthropic.com/v1/messages');
      expect(headers.get('authorization')).toBe('Bearer private-token-' + refreshes);
      expect(JSON.parse(String(init.body)).model).toBe('claude-test');
      if (++completions === 3) return Response.json({ error: { type: 'authentication_error' } }, { status: 401 });
      if (completions > 3) return Response.json({ error: { type: 'billing_error' } }, { status: 402 });
      return Response.json({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 2, output_tokens: 3 } });
    });
    const start = { action: 'start' as const, provider: 'claude' as const, profile_id: 'uprof_alpha' };
    await expect(call({ ...start, profile_id: 'uprof_other' })).rejects.toThrow(/profile/);
    const invalid = await call(start);
    expect(await callback(params, 'https://auth.claude.com')).toBe(400);
    await expect(call({ action: 'poll', attempt: invalid.attempt! })).rejects.toThrow();
    expect(rows()).toEqual([]);
    const login = await call(start);
    const url = new URL(login.authorize_url!);
    expect(url.origin + url.pathname).toBe('https://auth.claude.com/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: 'clid_test', request_uri: 'urn:request:1' });
    expect(await callback(params, 'https://identity.anthropic.com/users')).toBe(200);
    const result = await call({ action: 'poll', attempt: login.attempt! });
    expect(JSON.stringify([result, rows()])).not.toMatch(/private-|ocon_authorized/);
    expect(result.providers?.find(p => p.provider === 'claude')?.profiles).toEqual(['uprof_beta']);
    await expect(call(start)).rejects.toThrow(/already/);
    const id = result.id!;
    expect((await call({ action: 'models', id })).models).toEqual([{ id: 'claude-test', name: 'Claude test' }]);
    writeFileSync(path, 'header.private-rotated.sig');
    advance(3570000);
    const slot = source('claude', id, 'claude-test');
    expect((await Promise.all([complete(slot), complete(slot)])).map(r => r.text)).toEqual(['ok', 'ok']);
    expect(refreshes).toBe(1);
    await expect(complete(slot)).rejects.toMatchObject({ details: { status: 401 } });
    expect(completions).toBe(3); // The failed prompt was never replayed.
    expect((await call({ action: 'list' })).accounts?.[0]?.status).toBe('connected');
    await expect(complete(slot)).rejects.toMatchObject({ details: { status: 402 } });
    await expect(complete(slot)).rejects.toThrow(/limit/);
    expect(refreshes).toBe(2);
    expect(completions).toBe(4);
    await call({ action: 'disconnect', id, uses: [] });
    expect(revoked).toBe('ocon_authorized');
  });

  it('distinguishes Claude throttling, a customer credit stop and a shared operator cap across restart', async () => {
    const { call, complete, make } = fixture();
    const dir = mkdtempSync(join(tmpdir(), 'recued-claude-cap-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'assertion');
    writeFileSync(path, 'header.private-assertion.sig');
    vi.stubEnv('RECUED_CLAUDE_ASSERTION_FILE', path);
    vi.stubEnv('RECUED_CLAUDE_CLIENT_ID', 'clid_test');
    vi.stubEnv('RECUED_CLAUDE_PROFILE_IDS', 'uprof_alpha,uprof_beta');
    let params!: URLSearchParams;
    let calls = 0;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/par')) {
        params = init.body as URLSearchParams;
        return Response.json({ request_uri: 'urn:request:1' });
      }
      if (url.endsWith('/token')) return Response.json({ ...pair, scope: 'workspace:inference',
        connection_id: 'ocon_' + params.get('user_profile_id') });
      expect(url).toBe('https://api.anthropic.com/v1/messages');
      calls++;
      if (calls === 1) return Response.json({ error: { type: 'rate_limit_error', message: 'enforced_spend_limit_reached' } }, { status: 429 });
      if (calls === 2) return Response.json({ error: { type: 'billing_error',
        details: { error_code: 'linked_organization_spend_limit_reached' } } }, { status: 402 });
      return Response.json({ error: { type: 'rate_limit_error', message: 'long message '.repeat(30),
        details: { error_code: 'enforced_spend_limit_reached' } } }, { status: 429 });
    });
    async function link(profile_id: string) {
      const attempt = await call({ action: 'start', provider: 'claude', profile_id });
      await callback(params, 'https://identity.anthropic.com/users');
      return (await call({ action: 'poll', attempt: attempt.attempt! })).id!;
    }
    const a = await link('uprof_alpha'), b = await link('uprof_beta');
    await expect(complete(source('claude', a))).rejects.toMatchObject({ details: { status: 429 } });
    expect((await call({ action: 'list' })).accounts?.map(x => x.status)).toEqual(['connected', 'connected']);
    await expect(complete(source('claude', a))).rejects.toMatchObject({ details: { status: 402 } });
    expect((await call({ action: 'list' })).accounts?.map(x => x.status)).toEqual(['limited', 'connected']);
    await expect(complete(source('claude', b))).rejects.toThrow(/operator/);
    const reopened = make().aiConnections!;
    await call({ action: 'resume', id: a });
    expect(reopened.statusFor(a)).toBe('limited');
    expect((await call({ action: 'list' })).accounts?.every(x => x.operator_limited && x.retry_at! > Date.now())).toBe(true);
    await expect(complete(source('claude', a))).rejects.toThrow(/operator/);
    expect(calls).toBe(3);
    await expect(call({ action: 'resume', id: b })).rejects.toThrow(/changed/);
    expect(reopened.statusFor(b)).toBe('limited');
    await call({ action: 'resume', id: b, operator_limited: true });
    expect(reopened.statusFor(a)).toBe('connected');
    reopened.close();
  });

  it('uses a registered Chutes callback and blocks reuse of a possibly consumed refresh token across restarts', async () => {
    const { call, complete, manager, advance, make } = fixture();
    const listener = createServer();
    await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>(resolve => listener.close(() => resolve()));
    vi.stubEnv('RECUED_CHUTES_CLIENT_ID', 'chutes-app');
    vi.stubEnv('RECUED_CHUTES_CLIENT_SECRET', 'private-app-secret');
    vi.stubEnv('RECUED_CHUTES_CALLBACK_PORT', String(port));
    const start = await call({ action: 'start', provider: 'chutes' });
    const url = new URL(start.authorize_url!);
    expect(url.origin + url.pathname).toBe('https://api.chutes.ai/idp/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:' + port + '/auth/callback');
    expect(url.searchParams.get('scope')).toBe('openid profile chutes:invoke');
    expect(url.searchParams.has('client_secret')).toBe(false);
    expect(await callback(url.searchParams)).toBe(200);
    let refreshes = 0;
    vi.stubGlobal('fetch', async (endpoint: string, init: RequestInit) => {
      if (endpoint === 'https://api.chutes.ai/idp/token') {
        const form = init.body as URLSearchParams;
        expect(form.get('client_secret')).toBe('private-app-secret');
        if (form.get('grant_type') === 'refresh_token') {
          if (++refreshes === 1) return new Response(null, { status: 429, headers: { 'retry-after': '12' } });
          throw new Error('response lost');
        }
        checkVerifier(url.searchParams, form);
        return Response.json({ ...pair, scope: 'openid profile chutes:invoke' });
      }
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer private-access');
      if (endpoint === 'https://api.chutes.ai/idp/userinfo') return Response.json({ sub: '42', username: 'Ana' });
      if (endpoint === 'https://llm.chutes.ai/v1/models') return Response.json({ data: [
        { id: 'a/chat', output_modalities: ['text'] }, { id: 'a/image', output_modalities: ['image'] },
      ] });
      expect(endpoint).toBe('https://llm.chutes.ai/v1/chat/completions');
      return Response.json({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } });
    });
    const { id } = await call({ action: 'poll', attempt: start.attempt! });
    const slot = source('chutes', id!, 'a/chat');
    expect((await call({ action: 'models', id: id! })).models).toEqual([{ id: 'a/chat', name: 'a/chat' }]);
    expect((await complete(slot)).text).toBe('hello');
    manager.setSlot1(slot);
    advance(3570000);
    await expect(complete(slot)).rejects.toMatchObject({ details: { status: 429, retry_after_ms: 12000 } });
    await expect(complete(slot)).rejects.toThrow(/delay renewal/);
    expect(refreshes).toBe(1);
    advance(12001);
    await expect(complete(slot)).rejects.toThrow(/renew/);
    expect(make().getConfig().slot_1?.ai_connection_status).toBe('reconnect');
    await expect(complete(slot)).rejects.toThrow(/Reconnect/);
    expect(refreshes).toBe(2);
  });
});
