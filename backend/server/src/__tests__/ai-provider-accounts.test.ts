import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { aiAccountEndpoint, isFreePoolSource, type AiAccountRequest, type AiAccountProvider } from '@recued/contracts';
import { createDefaultRegistry, type LLMSlot } from '@recued/llm';
import { createAiConnections } from '../connections/ai-accounts.js';
import { createCopilotTransport, type CopilotSdk } from '../connections/ai-copilot.js';

const nativeFetch = globalThis.fetch;
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const slot = (provider: AiAccountProvider, id: string, model = 'small'): LLMSlot => ({
  ...aiAccountEndpoint(provider), ai_connection_id: id, api_key: '', model, speed: 'fast', supports_json: true,
});
function fixture(copilot = createCopilotTransport(() => undefined)) {
  for (const name of ['POE', 'HUGGINGFACE', 'COPILOT']) vi.stubEnv('RECUED_' + name + '_CLIENT_ID', '');
  const db = new Database(':memory:');
  const service = createAiConnections(db, () => Buffer.alloc(32, 8), copilot);
  cleanup.push(() => { service.close(); db.close(); });
  let time = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => time);
  const owner = {};
  const call = (args: AiAccountRequest, client = owner) => service.request(args, client, () => []);
  const adapter = createDefaultRegistry({ connected: service.complete })('openai-compatible');
  const complete = (source: LLMSlot, signal?: AbortSignal) => adapter.complete(source,
    [{ role: 'system', content: 'Be brief' }, { role: 'user', content: 'Hello' }],
    { model: source.model, thinking: true, max_tokens: 48, timeout_ms: 5000, signal });
  return { call, complete, advance: (ms = 5000) => { time += ms; }, rows: () => db.prepare('SELECT * FROM ai_connections').all() };
}

const completion = () => Response.json({
  choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
});
const device = (verification_uri = 'https://huggingface.co/device') => Response.json({
  user_code: 'ABCD-1234', device_code: 'server-only-device', verification_uri, interval: 5, expires_in: 300,
});

describe('Connected model providers', () => {
  it('binds Poe consent to PKCE, checks total points, and stops the shared key on exhaustion or expiry', async () => {
    const { call, complete, advance, rows } = fixture();
    await expect(call({ action: 'start', provider: 'poe' })).rejects.toThrow(/client ID/);
    const start = await call({ action: 'start', provider: 'poe', client_id: 'public-poe' });
    const url = new URL(start.authorize_url!);
    expect(url.origin + url.pathname).toBe('https://poe.com/oauth/authorize');
    expect(url.searchParams.get('scope')).toBe('apikey:create');
    const callback = new URL(url.searchParams.get('redirect_uri')!);
    expect(callback.hostname).toBe('localhost');
    callback.search = new URLSearchParams({ state: 'wrong', code: 'abc' }).toString();
    expect((await nativeFetch(callback)).status).toBe(400);
    callback.searchParams.set('state', url.searchParams.get('state')!);
    callback.searchParams.set('client_id', 'wrong-client');
    expect((await nativeFetch(callback)).status).toBe(200);
    let requests = 0;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      expect(init.redirect).toBe('error');
      if (input === 'https://api.poe.com/token') {
        const form = init.body as URLSearchParams;
        expect(Object.fromEntries(form)).toMatchObject({ client_id: 'public-poe', code: 'abc',
          grant_type: 'authorization_code', redirect_uri: url.searchParams.get('redirect_uri') });
        expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
        return Response.json({ api_key: 'private-poe', api_key_expires_in: 300 });
      }
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer private-poe');
      if (input === 'https://api.poe.com/usage/current_balance') return Response.json({ current_point_balance: 0 });
      if (input === 'https://api.poe.com/v1/models') return Response.json({ data: [
        { id: 'small' }, { id: 'image', architecture: { output_modalities: ['image'] } },
      ] });
      expect(input).toBe('https://api.poe.com/v1/chat/completions');
      expect(JSON.parse(String(init.body))).toMatchObject({ reasoning_effort: 'medium' });
      return ++requests === 1 ? new Response('out of points', { status: 402 }) : completion();
    });
    const result = await call({ action: 'poll', attempt: start.attempt! });
    const id = result.id!;
    expect(JSON.stringify([result, rows()])).not.toContain('private-poe');
    expect(await call({ action: 'models', id })).toEqual({ models: [{ id: 'small', name: 'small' }] });
    expect(isFreePoolSource(slot('poe', id, 'small:free'))).toBe(false);
    await expect(complete(slot('poe', id))).rejects.toMatchObject({ details: { status: 402 } });
    await expect(complete(slot('poe', id, 'large'))).rejects.toThrow(/limit/);
    expect(requests).toBe(1);
    expect(await call({ action: 'balance', id })).toEqual({ points: 0 });
    await call({ action: 'resume', id });
    expect((await complete(slot('poe', id))).text).toBe('ok');
    advance(301000);
    expect((await call({ action: 'list' })).accounts?.[0]?.status).toBe('reconnect');
    await expect(complete(slot('poe', id))).rejects.toThrow(/Reconnect/);
    expect(requests).toBe(2);
  });

  it('paces device polling, shares one Hugging Face renewal, and prevents a different user taking over a saved grant', async () => {
    const { call, advance, complete, rows } = fixture();
    let polls = 0, renewals = 0;
    let subject = 'one';
    const answers: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const form = init.body as URLSearchParams;
      if (url === 'https://huggingface.co/oauth/device') {
        expect(Object.fromEntries(form)).toEqual({ scope: 'openid profile inference-api', client_id: 'public-app' });
        return device();
      }
      if (url === 'https://huggingface.co/oauth/token') {
        if (form.get('grant_type') === 'refresh_token') {
          expect(form.get('refresh_token')).toBe('private-refresh-' + subject);
          ++renewals;
          return Response.json({ access_token: 'private-renewed-' + subject, expires_in: 3600 });
        }
        expect(form.get('device_code')).toBe('server-only-device');
        if (++polls === 1) return Response.json({ error: 'slow_down' }, { status: 400 });
        if (polls === 2) return Response.json({ error: 'authorization_pending' }, { status: 400 });
        return Response.json({ access_token: 'private-' + subject, refresh_token: 'private-refresh-' + subject, expires_in: 1 });
      }
      if (url === 'https://huggingface.co/oauth/userinfo') return Response.json({ sub: subject, preferred_username: 'Ada' });
      if (url === 'https://router.huggingface.co/v1/models') return Response.json({ data: [
        { id: 'vendor/ready', providers: [{ status: 'live' }] }, { id: 'vendor/offline', providers: [{ status: 'staging' }] },
      ] });
      expect(url).toBe('https://router.huggingface.co/v1/chat/completions');
      answers.push(new Headers(init.headers).get('authorization')!);
      return completion();
    });
    const start = await call({ action: 'start', provider: 'huggingface', client_id: 'public-app' });
    expect(start).toMatchObject({ user_code: 'ABCD-1234', poll_after_ms: 5000 });
    const poll = { action: 'poll' as const, attempt: start.attempt! };
    await expect(call(poll, {})).rejects.toThrow(/expired/);
    expect(await call(poll)).toMatchObject({ pending: true });
    expect(polls).toBe(0);
    advance();
    expect(await call(poll)).toMatchObject({ pending: true, poll_after_ms: 10000 });
    advance(10000);
    expect(await call(poll)).toMatchObject({ pending: true, poll_after_ms: 10000 });
    advance(10000);
    const result = await call(poll);
    const id = result.id!;
    expect(result.accounts?.[0].label).toContain('Ada');
    expect(JSON.stringify([start, result, rows()])).not.toMatch(/server-only-device|private-|public-app/);
    await Promise.all([complete(slot('huggingface', id)), complete(slot('huggingface', id, 'large'))]);
    expect(renewals).toBe(1);
    expect(await call({ action: 'models', id })).toEqual({ models: [{ id: 'vendor/ready', name: 'vendor/ready' }] });
    await expect(complete(slot('poe', id))).rejects.toThrow();
    const duplicate = await call({ action: 'start', provider: 'huggingface' });
    advance();
    await expect(call({ action: 'poll', attempt: duplicate.attempt! })).rejects.toThrow(/already connected/);
    subject = 'two';
    const second = await call({ action: 'start', provider: 'huggingface', account_id: id });
    advance();
    await expect(call({ action: 'poll', attempt: second.attempt! })).rejects.toThrow(/original account/);
    const third = await call({ action: 'start', provider: 'huggingface' });
    advance();
    const another = await call({ action: 'poll', attempt: third.attempt! });
    expect(another.id).not.toBe(id);
    await complete(slot('huggingface', another.id!));
    await complete(slot('huggingface', id));
    expect(answers).toEqual(['Bearer private-renewed-one', 'Bearer private-renewed-one', 'Bearer private-renewed-two', 'Bearer private-renewed-one']);
  });

  it('requires the Copilot runtime before beginning device authorization and rejects an unexpected verification host', async () => {
    const { call } = fixture();
    const fetch = vi.fn(async () => device('https://huggingface.co.example.com/device'));
    vi.stubGlobal('fetch', fetch);
    expect((await call({ action: 'list' })).providers?.find(p => p.provider === 'copilot')?.unavailable).toMatch(/copilot-sdk/);
    await expect(call({ action: 'start', provider: 'copilot', client_id: 'app' })).rejects.toThrow(/copilot-sdk/);
    expect(fetch).not.toHaveBeenCalled();
    await expect(call({ action: 'start', provider: 'huggingface', client_id: 'app' })).rejects.toThrow(/verification address/);
  });

  it('uses only the selected GitHub identity in an isolated Copilot session and distinguishes quota from throttling', async () => {
    type Options = Parameters<InstanceType<CopilotSdk['CopilotClient']>['createSession']>[0];
    let mode: 'success' | 'quota' | 'busy' = 'success';
    const stop = vi.fn(async () => {});
    const starts = vi.fn();
    const session = vi.fn(async (options: Options) => ({
      async sendAndWait(message: { prompt: string }) {
        expect(message.prompt).toBe('Hello');
        if (mode !== 'success') {
          options.events.onEvent({ type: 'session.error', data: { statusCode: mode === 'quota' ? 402 : 429 } });
          throw new Error('private-github');
        }
        options.events.onEvent({ type: 'assistant.usage', data: { inputTokens: 7, outputTokens: 3 } });
        return { data: { content: 'Copilot reply' } };
      },
    }));
    const transport = createCopilotTransport(() => ({
      RuntimeConnection: { forSpawnedStdio: opts => opts },
      CopilotClient: class {
        constructor(options: unknown) { starts(options); }
        start = async () => {};
        forceStop = stop;
        listModels = async () => [
          { id: 'disabled', name: 'Disabled', policy: { state: 'disabled' } }, { id: 'auto', name: 'Auto' },
          { id: 'small', name: 'Small', supportedReasoningEfforts: ['low', 'medium'] },
        ];
        createSession = session;
      },
    }));
    const { call, complete, advance } = fixture(transport);
    const runtime = vi.spyOn(transport, 'available');
    vi.stubEnv('RECUED_COPILOT_CLIENT_ID', 'github-client');
    vi.stubEnv('GH_TOKEN', 'host-credential');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url === 'https://github.com/login/device/code') {
        expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ client_id: 'github-client', scope: 'offline_access' });
        return device('https://github.com/login/device');
      }
      if (url === 'https://github.com/login/oauth/access_token') {
        const fields = Object.fromEntries(init.body as URLSearchParams);
        if (fields.grant_type === 'refresh_token') {
          expect(fields).toEqual({ client_id: 'github-client', grant_type: 'refresh_token', refresh_token: 'private-old' });
          return Response.json({ access_token: 'private-github', expires_in: 28800, refresh_token: 'private-new' });
        }
        return Response.json({ access_token: 'first-github', expires_in: 28800, refresh_token: 'private-old' });
      }
      expect(url).toBe('https://api.github.com/user');
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer first-github');
      return Response.json({ login: 'ada', id: 42 });
    });
    const { attempt } = await call({ action: 'start', provider: 'copilot', client_id: 'ignored' });
    advance();
    const { id } = await call({ action: 'poll', attempt: attempt! });
    advance(28800000);
    expect((await call({ action: 'models', id: id! })).models).toEqual([{ id: 'small', name: 'Small' }]);
    const source = slot('copilot', id!);
    await expect(complete({ ...source, model: 'disabled' })).rejects.toThrow(/enabled/);
    expect(session).not.toHaveBeenCalled();
    expect(await complete(source)).toMatchObject({ text: 'Copilot reply', usage: { total_tokens: 10 } });
    expect(starts.mock.calls[0][0]).toMatchObject({ mode: 'empty', github: { useLoggedInUser: false, token: 'private-github' } });
    expect(starts.mock.calls[0][0].runtime.env).not.toHaveProperty('GH_TOKEN');
    expect(starts.mock.calls[0][0].runtime.baseDirectory).not.toBe(starts.mock.calls[1][0].runtime.baseDirectory);
    const opts = session.mock.calls[0][0];
    expect(opts).toMatchObject({ policy: { allowedModels: ['small'] }, enableConfigDiscovery: false,
      tools: { availableTools: [] }, inference: { reasoningEffort: 'medium' }, systemMessage: { mode: 'replace', content: 'Be brief' } });
    expect(opts.permissions.onRequest().kind).toMatch(/^denied/);
    runtime.mockReturnValueOnce(false);
    await expect(complete(source)).rejects.toThrow(/copilot-sdk/);
    mode = 'busy';
    await expect(complete(source)).rejects.toThrow(/busy/);
    expect((await call({ action: 'list' })).accounts?.[0].status).toBe('connected');
    mode = 'quota';
    await expect(complete(source)).rejects.toThrow(/usage limit/);
    expect((await call({ action: 'list' })).accounts?.[0].status).toBe('limited');
    expect(stop.mock.calls.length).toBe(starts.mock.calls.length);
  });

  it('drops device credentials if the owner cancels while identity verification is running', async () => {
    const { call, advance, rows } = fixture();
    let finish!: (response: Response) => void, began!: () => void;
    const response = new Promise<Response>(resolve => { finish = resolve; });
    const checking = new Promise<void>(resolve => { began = resolve; });
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/device')) return device();
      if (url.endsWith('/token')) return Response.json({ access_token: 'private' });
      began();
      return response;
    });
    const { attempt } = await call({ action: 'start', provider: 'huggingface', client_id: 'app' });
    advance();
    const result = call({ action: 'poll', attempt: attempt! });
    await checking;
    await call({ action: 'cancel', attempt: attempt! });
    finish(Response.json({ sub: 'user' }));
    await expect(result).rejects.toThrow(/changed/);
    expect(rows()).toEqual([]);
  });
});
