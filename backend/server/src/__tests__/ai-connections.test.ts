import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import Database from 'better-sqlite3';
import { createDefaultRegistry, createQuotaTracker, type LLMSlot } from '@recued/llm';
import { type AiAccountRequest, OPENROUTER_API_BASE } from '@recued/contracts';
import { createLLMConfigManager } from '../llm-config.js';
import { makeConfigHandlers } from '../config-schema.js';

const nativeFetch = globalThis.fetch;
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const issuer = 'https://auth.openai.com';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const challenge = (s: string) => createHash('sha256').update(s).digest('base64url');
const slot = (id: string, model = 'small'): LLMSlot => ({
  provider: 'openai', model, api_key: '', ai_connection_id: id, speed: 'fast', supports_json: true,
});
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Real loopback, signature verification, credential store, config RPC and adapters.
// Only the provider's HTTPS endpoints are simulated.
function fixture() {
  const db = new Database(':memory:');
  const manager = createLLMConfigManager(db, { getEncryptionKey: () => Buffer.alloc(32, 3) });
  cleanup.push(() => { manager.aiConnections!.close(); db.close(); });
  const adapters = createDefaultRegistry({ connected: manager.aiConnections!.complete });
  const probe = { adapters, quota: createQuotaTracker() };
  const handlers = makeConfigHandlers(manager, undefined, probe)!.handlers;
  const owner = {} as never;
  const account = (args: AiAccountRequest) => handlers['collection.connection.aiAccount'](args, owner);
  const complete = (source: LLMSlot) => adapters(source.provider).complete(source,
    [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hello' }],
    { model: source.model, thinking: false, timeout_ms: 5000, max_tokens: 24 });
  const state = { keyUsage: { usage_daily: 1.5, limit_remaining: 0, limit_reset: 'weekly', label: 'private' },
    resetScope: 'workspace',
    refreshRefusal: '', incomplete: false, waitForRefresh: undefined as Promise<void> | undefined, streamFailure: false, nonce: '', pkce: '', subject: 'owner-a', expires: 3600, refreshes: 0,
    limitation: false, badNonce: false, planAccess: true, revoked: '', requests: [] as Array<{ auth: string; body: Record<string, unknown> }> };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === issuer + '/.well-known/openid-configuration') {
      return Response.json({ issuer, jwks_uri: issuer + '/keys', revocation_endpoint: issuer + '/revoke' });
    }
    if (url === issuer + '/keys') return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: '1' }] });
    if (url === issuer + '/revoke') {
      state.revoked = (init.body as URLSearchParams).get('token')!;
      return Response.json({});
    }
    if (url === issuer + '/api/accounts/oauth/token') {
      const body = init.body as URLSearchParams;
      if (body.get('grant_type') === 'refresh_token') {
        state.refreshes++;
        if (state.waitForRefresh) await state.waitForRefresh;
        if (state.refreshRefusal) return Response.json({ error: state.refreshRefusal }, { status: 400 });
        return Response.json({ access_token: 'rotated-secret', refresh_token: 'new-private', token_type: 'Bearer', expires_in: 3600 });
      }
      expect(challenge(body.get('code_verifier')!)).toBe(state.pkce);
      const data = encode({ alg: 'RS256', kid: '1' }) + '.' + encode({
        sub: state.subject, nonce: state.badNonce ? 'other' : state.nonce, iss: issuer, aud: body.get('client_id'),
        email: state.subject + '@example.org', exp: Date.now() / 1000 + 500,
      });
      return Response.json({
        ...(state.planAccess ? {
          access_token: 'test-secret-' + state.subject, refresh_token: 'refresh-private', expires_in: state.expires,
          scope: 'openid resource.invoke chatgpt.tokens.use.direct', token_type: 'Bearer',
        } : { scope: 'openid' }),
        id_token: data + '.' + sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url'),
      });
    }
    if (url === OPENROUTER_API_BASE + '/auth/keys') {
      expect(challenge(JSON.parse(String(init.body)).code_verifier)).toBe(state.pkce);
      return Response.json({ key: 'router-private' });
    }
    if (url === OPENROUTER_API_BASE + '/key') {
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer router-private');
      expect(init.redirect).toBe('error');
      return Response.json({ data: { ...state.keyUsage,
        effective_budget: { scope: state.resetScope, resets_at: '2026-12-21T00:00:00.000Z', budget_id: 'private' } } });
    }
    if (url === OPENROUTER_API_BASE + '/chat/completions') {
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer router-private');
      expect(init.redirect).toBe('error');
      return Response.json({ choices: [{ message: { content: 'router reply' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } });
    }
    if (url === 'https://api.openai.com/v1/models') {
      return Response.json({ models: [{ slug: 'small', display_name: 'Small', visibility: 'list' }, { slug: 'hidden' }] });
    }
    if (url === 'https://api.openai.com/v1/responses') {
      state.requests.push({ auth: new Headers(init.headers).get('authorization')!, body: JSON.parse(String(init.body)) });
      if (state.incomplete) return new Response(
        'data: {"type":"response.output_text.delta","delta":"partial"}\n\n' +
        'data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"},' +
        '"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}}\n\n');
      if (state.streamFailure) return new Response(
        'data: {"type":"response.output_text.delta","delta":"partial"}\n\n' +
        'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n');
      if (state.limitation) return Response.json({ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, { status: 429 });
      return new Response('data: {"type":"response.output_text.delta","delta":"ok"}\n\n' +
        'data: {"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}}\n\n');
    }
    throw new Error('Unexpected provider request');
  });
  const start = async (provider: 'chatgpt' | 'openrouter' = 'chatgpt', account_id?: string) => {
    const result = await account({ action: 'start', provider, account_id });
    const query = new URL(result.authorize_url!).searchParams;
    state.nonce = query.get('nonce')!;
    state.pkce = query.get('code_challenge')!;
    const callback = new URL((query.get('redirect_uri') ?? query.get('callback_url'))!);
    callback.searchParams.set('state', query.get('state')!);
    callback.searchParams.set('code', 'test-code');
    if (provider === 'chatgpt') callback.searchParams.set('client_id', account_id ? query.get('client_id')! : 'client-' + state.subject);
    const finish = async () => {
      expect((await nativeFetch(callback)).status).toBe(200);
      return account({ action: 'poll', attempt: result.attempt! });
    };
    return { callback, attempt: result.attempt!, finish };
  };
  return { manager, handlers, db, owner, account, complete, state, start, probe };
}

describe('AI account connections', () => {
  it('requires a live owner, matching state, single use and a signed identity bound to this sign-in', async () => {
    const { start, account, handlers, state } = fixture();
    const { attempt, callback, finish } = await start();
    const wrong = new URL(callback);
    wrong.searchParams.set('state', 'wrong');
    expect((await nativeFetch(wrong)).status).toBe(400);
    await expect(handlers['collection.connection.aiAccount']({ action: 'poll', attempt }, {} as never)).rejects.toThrow(/expired/);
    expect(await account({ action: 'poll', attempt })).toEqual({ pending: true });
    state.badNonce = true;
    await expect(finish()).rejects.toThrow(/verify/);
    await expect(account({ action: 'poll', attempt })).rejects.toThrow(/expired/);
    expect((await account({ action: 'list' })).accounts).toEqual([]);
  });

  it('keeps a verified identity without plan permission unavailable until the user explicitly grants access', async () => {
    const { start, complete, state } = fixture();
    state.planAccess = false;
    const first = await (await start()).finish();
    expect(first.accounts?.[0]?.status).toBe('reconnect');
    await expect(complete(slot(first.id!))).rejects.toThrow(/Reconnect/);
    expect(state.requests).toHaveLength(0);
    state.planAccess = true;
    const restored = await (await start('chatgpt', first.id)).finish();
    expect(restored.id).toBe(first.id);
    expect(restored.accounts?.[0]?.status).toBe('connected');
  });

  it('shares one encrypted grant and refresh across models, probes the draft, and disconnects only after confirming every use', async () => {
    const { start, state, handlers: h, owner, db, manager, account, complete } = fixture();
    state.expires = 10;
    const result = await (await start()).finish();
    const id = result.id!;
    const reopened = createLLMConfigManager(db, { getEncryptionKey: () => Buffer.alloc(32, 3) });
    expect(reopened.aiConnections?.statusFor(id)).toBe('connected');
    const locked = createLLMConfigManager(db, { getEncryptionKey: () => null });
    await expect(locked.aiConnections!.request({ action: 'list' }, owner, () => [])).rejects.toThrow(/Unlock/);
    await h['server.setLLMSlot']({ slot_key: 'slot_1', slot: { ...slot(id), ai_connection_id: undefined, api_key: 'old-key' } }, owner);
    await h['server.setLLMSlot']({ slot_key: 'slot_1', slot: { ...slot(id) } }, owner);
    await h['server.setLLMSlot']({ slot_key: 'slot_2', slot: { ...slot(id, 'large'), thinking: 'on' } }, owner);
    await h['server.upsertFreePoolEntry']({ entry: { ...slot(id), id: 'shared', type: 'api', enabled: true } }, owner);
    const snapshot = await h['server.getLLMConfig'](undefined, owner);
    expect(snapshot.config.slot_1).toMatchObject({ ai_connection_id: id, has_key: false });
    expect(JSON.stringify([snapshot, result, db.prepare('SELECT * FROM ai_connections').all()])).not.toMatch(/test-secret|refresh-private|old-key/);
    const config = manager.getConfig();
    const answers = await Promise.all([complete(config.slot_1!), complete(config.slot_2!)]);
    expect(answers.map(a => a.text)).toEqual(['ok', 'ok']);
    expect(state.refreshes).toBe(1);
    expect(state.requests.map(r => r.body.model)).toEqual(['small', 'large']);
    expect(state.requests[0]).toMatchObject({ auth: 'Bearer rotated-secret', body: { stream: true, store: false } });
    expect(state.requests[0]!.body).not.toHaveProperty('max_output_tokens');
    expect(await account({ action: 'models', id })).toEqual({ models: [{ id: 'small', name: 'Small' }] });
    const probe = await h['server.probeLlmSource']({ target: { kind: 'slot', slot_key: 'slot_2' },
      draft: { provider: 'openai', ai_connection_id: id, model: 'preview', thinking: 'on' } }, owner);
    expect(probe.ok).toBe(true);
    expect(state.requests.at(-1)!.body).toMatchObject({ model: 'preview', reasoning: { effort: 'medium' } });
    expect(manager.getConfig().slot_2!.model).toBe('large');
    await expect(account({ action: 'disconnect', id, uses: [] })).rejects.toThrow(/changed/);
    const uses = (await account({ action: 'list' })).accounts![0]!.uses;
    expect(uses).toEqual(['pool:shared', 'slot_1', 'slot_2']);
    await account({ action: 'disconnect', id, uses });
    expect(state.revoked).toBe('new-private');
    await expect(complete(config.slot_1!)).rejects.toThrow(/Reconnect/);
    expect(manager.getConfig().slot_2?.ai_connection_status).toBe('reconnect');
    expect(manager.getConfig().free_pool?.[0]?.ai_connection_status).toBe('reconnect');
  });

  it('does not restore a disconnected account when a token renewal returns late', async () => {
    const { state, start, account, complete } = fixture();
    state.expires = 1;
    const id = (await (await start()).finish()).id!;
    let release!: () => void;
    state.waitForRefresh = new Promise(resolve => { release = resolve; });
    const pending = complete(slot(id));
    expect(state.refreshes).toBe(1);
    await account({ action: 'disconnect', id, uses: [] });
    release();
    await expect(pending).rejects.toThrow();
    expect(state.requests).toEqual([]);
    expect((await account({ action: 'list' })).accounts).toEqual([]);
  });

  it('keeps a client configuration error recoverable but stops using a rejected refresh token', async () => {
    const { start, account, complete, state } = fixture();
    state.expires = 10;
    const id = (await (await start()).finish()).id!;
    state.refreshRefusal = 'invalid_client';
    await expect(complete(slot(id))).rejects.toThrow(/renew/);
    expect((await account({ action: 'list' })).accounts?.[0]?.status).toBe('connected');
    state.refreshRefusal = 'refresh_token_reused';
    await expect(complete(slot(id))).rejects.toThrow(/Reconnect/);
    await expect(complete(slot(id))).rejects.toThrow(/Reconnect/);
    expect(state.refreshes).toBe(2);
    expect(state.requests).toHaveLength(0);
    expect((await account({ action: 'list' })).accounts?.[0]?.status).toBe('reconnect');
    expect((await (await start('chatgpt', id)).finish()).id).toBe(id);
  });

  it('discards an incomplete ChatGPT result while preserving its usage for output-limit handling', async () => {
    const { start, complete, state } = fixture();
    const id = (await (await start()).finish()).id!;
    state.incomplete = true;
    await expect(complete(slot(id))).rejects.toMatchObject({
      code: 'AI_RESPONSE_PARSE_FAILED', details: { finish_reason: 'length', usage: { total_tokens: 3 } },
    });
    expect(state.requests).toHaveLength(1);
  });

  it('discards partial text on a streamed quota failure and pauses the grant', async () => {
    const { state, start, account, complete } = fixture();
    const id = (await (await start()).finish()).id!;
    state.streamFailure = true;
    await expect(complete(slot(id))).rejects.toThrow(/limit/);
    expect((await account({ action: 'list' })).accounts?.[0]?.status).toBe('limited');
  });

  it('isolates two accounts at the same provider, including quota and reconnect decisions', async () => {
    const { manager, account, complete, start, state } = fixture();
    const a = (await (await start()).finish()).id!;
    state.subject = 'owner-b';
    const b = (await (await start()).finish()).id!;
    expect(a).not.toBe(b);
    await expect((await start('chatgpt', a)).finish()).rejects.toThrow(/different/);
    manager.setSlot1(slot(a));
    manager.setSlot2(slot(b));
    state.limitation = true;
    await expect(complete(slot(a))).rejects.toThrow(/limit/);
    expect(manager.getConfig().slot_1?.ai_connection_status).toBe('limited');
    expect(manager.getConfig().slot_2?.ai_connection_status).toBeUndefined();
    state.limitation = false;
    await expect(complete(slot(a, 'large'))).rejects.toThrow(/limit/);
    await complete(slot(b));
    expect(state.requests.map(r => r.auth)).toEqual(['Bearer test-secret-owner-a', 'Bearer test-secret-owner-b']);
    await account({ action: 'resume', id: a });
    expect(manager.getConfig().slot_1?.ai_connection_status).toBeUndefined();
    await complete(slot(a));
    expect(state.requests.at(-1)!.auth).toBe('Bearer test-secret-owner-a');
  });

  it('reads the connected key limit without exposing key metadata or accepting negative spend', async () => {
    const { start, account, state } = fixture();
    const grant = await (await start('openrouter')).finish();
    const id = grant.id!;
    expect(grant.accounts?.[0]?.key_usage_available).toBe(true);
    expect(await account({ action: 'balance', id })).toEqual({ router_usage: { daily: 1.5, remaining: 0, reset: 'weekly' } });
    state.resetScope = 'key_limit';
    expect((await account({ action: 'balance', id })).router_usage?.reset_at).toBe(Date.parse('2026-12-21T00:00:00Z'));
    state.keyUsage.usage_daily = -1;
    await expect(account({ action: 'balance', id })).rejects.toThrow(/valid key usage/);
  });

  it('keeps limits separate across shared slots and pool entries and rolls the UTC day without a new call', async () => {
    const { start, handlers, probe, owner } = fixture();
    const id = (await (await start()).finish()).id!;
    await handlers['server.setLLMSlot']({ slot_key: 'slot_1', slot: { ...slot(id), daily_budget_tokens: 10 } }, owner);
    await handlers['server.setLLMSlot']({ slot_key: 'slot_2', slot: { ...slot(id, 'large') } }, owner);
    await handlers['server.upsertFreePoolEntry']({ entry: { ...slot(id), id: 'shared', type: 'api', enabled: true, daily_cap_tokens: 2 } }, owner);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T23:59:50Z'));
    probe.quota.recordUsage('slot_1', 11);
    probe.quota.recordUsage('slot_2', 3);
    probe.quota.recordUsage('shared', 1);
    const read = async () => (await handlers['collection.connection.aiAccount']({ action: 'list' },
      { instance_id: 'test', client_kind: 'webclient', client_token_id: 'owner' } as never)).accounts?.[0]?.usage;
    expect(await read()).toEqual({ day: '2026-12-17', sources: [
      { source: 'slot_1', model: 'small', tokens_today: 11, limit: 10 },
      { source: 'slot_2', model: 'large', tokens_today: 3 },
      { source: 'pool:shared', model: 'small', tokens_today: 1, limit: 2 },
    ] });
    clock.mockReturnValue(Date.parse('2026-12-18T00:00:00Z'));
    expect((await read())?.sources.map(s => s.tokens_today)).toEqual([0, 0, 0]);
    expect((await read())?.day).toBe('2026-12-18');
    expect((await handlers['collection.connection.aiAccount']({ action: 'list' }, owner)).accounts?.[0]?.usage).toBeUndefined();
  });

  it('previews only affected scheduled prompt names for the owner, following Chat overrides and both pools', async () => {
    const { start, manager, handlers, probe, owner, state } = fixture();
    const id = (await (await start('openrouter')).finish()).id!;
    const router = { ...slot(id), provider: 'openai-compatible' as const, base_url: OPENROUTER_API_BASE };
    manager.setSlot1(router);
    manager.setSlot2({ ...slot(id, 'key-only'), ai_connection_id: undefined, api_key: 'local-key' });
    await handlers['server.upsertFreePoolEntry']({ entry: { ...router, model: 'org/small:free', id: 'shared', type: 'api', enabled: true } }, owner);
    const list = vi.fn(async () => [
      { title: 'Personal', enabled: true, model_source_id: 'slot_1' as const, prompt: 'private body' },
      { title: 'Other', enabled: true, model_source_id: 'slot_2' as const },
      { title: 'By default', enabled: true, model_source_id: null },
      { title: 'In Chat', enabled: false, chat_model_override: 'slot_1' as const },
      { title: 'Costs credits', enabled: true, model_source_id: 'account_pool' as const },
      { title: 'Free only', enabled: true, model_source_id: 'free_pool' as const },
    ]);
    const rpc = makeConfigHandlers(manager, undefined, probe, undefined,
      { list, defaultSource: () => 'slot_2' })!.handlers['collection.connection.aiAccount'];
    const client = { instance_id: 'test', client_kind: 'webclient', client_token_id: 'owner' } as never;
    const request = { action: 'schedule_impact', target: { kind: 'account', id } } as const;
    await expect(rpc(request, owner)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(list).not.toHaveBeenCalled();
    expect((await rpc(request, client)).schedule_impact).toEqual([
      { title: 'Personal', enabled: true, route: 'slot_1' },
      { title: 'Costs credits', enabled: true, route: 'account_pool' },
      { title: 'Free only', enabled: true, route: 'free_pool' },
      { title: 'In Chat', enabled: false, route: 'slot_1', inherited: 'conversation' },
    ]);
    expect((await rpc({ action: 'schedule_impact', target: { kind: 'slot', key: 'slot_2' } }, client)).schedule_impact)
      .toEqual([{ title: 'Other', enabled: true, route: 'slot_2' }, { title: 'By default', enabled: true, route: 'slot_2', inherited: 'default' }]);
    expect((await rpc({ action: 'schedule_impact', target: { kind: 'pool', id: 'shared' } }, client)).schedule_impact?.map(r => r.title))
      .toEqual(['Costs credits', 'Free only']);
    expect(state.requests).toHaveLength(0);
  });

  it('binds OpenRouter credentials to its fixed endpoint and drops references when switching to an API key', async () => {
    const { start, manager, account, complete } = fixture();
    const grant = await (await start('openrouter')).finish();
    expect(JSON.stringify(grant)).not.toContain('router-private');
    const id = grant.id!;
    const source: LLMSlot = { ...slot(id), provider: 'openai-compatible', base_url: OPENROUTER_API_BASE };
    manager.setSlot1(source);
    expect(await complete(manager.getConfig().slot_1!)).toMatchObject({ text: 'router reply', usage: { total_tokens: 7 } });
    expect(() => manager.setSlot1({ ...source, api_key: 'key' })).toThrow();
    await expect(complete({ ...source, base_url: 'https://example.org' })).rejects.toThrow();
    manager.setSlot1({ ...source, ai_connection_id: undefined, api_key: 'replacement' });
    expect(manager.getConfig().slot_1?.ai_connection_id).toBeUndefined();
    expect((await account({ action: 'disconnect', id, uses: [] })).notice).toMatch(/Revoke/);
  });
});
