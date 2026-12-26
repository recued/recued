/** Copilot is an optional, separately installed SDK with a platform binary.
 * Each call gets an isolated, tool-free runtime and only the selected token.
 * Never use the machine's CLI login or treat the token as an OpenAI key. */
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LLMError, type LLMAdapter, type LLMMessage } from '@recued/llm';

const version = '2.0.14';
const setup = 'On the server, run npm install --prefix "$HOME/.recued/copilot" --save-exact @microsoft/copilot-sdk@' +
  version + ' then refresh accounts.';
const unavailable = (message: string, status?: number) => new LLMError('AI_LLM_UNAVAILABLE', message, { status });
type Model = { id: string; name: string; policy?: { state: string }; supportedReasoningEfforts?: string[] };
type Event = { type: string; data: {
  model?: string; inputTokens?: number; outputTokens?: number; finishReason?: string; contentFilterTriggered?: boolean;
  statusCode?: number; errorType?: string; errorCode?: string;
} };
interface Client {
  start(): Promise<void>;
  forceStop(): Promise<void>;
  listModels(): Promise<Model[]>;
  createSession(options: {
    model: string; policy: { allowedModels: string[] }; enableConfigDiscovery: false;
    tools: { availableTools: never[] }; interaction: { autoModeRecovery: false };
    permissions: { onRequest(): { kind: string } }; events: { onEvent(event: Event): void };
    systemMessage: { mode: 'replace'; content: string }; inference?: { reasoningEffort: string };
  }): Promise<{ sendAndWait(message: { prompt: string; maxToolTurns: number; responseSchema?: Record<string, unknown> },
    timeout: number): Promise<{data: {content: string}} | undefined> }>;
}
export interface CopilotSdk {
  RuntimeConnection: { forSpawnedStdio(options: { baseDirectory: string; workingDirectory: string; env: NodeJS.ProcessEnv }): unknown };
  CopilotClient: new (options: { mode: 'empty'; runtime: unknown; github: {token: string; useLoggedInUser: false} }) => Client;
}
function installedSdk(): CopilotSdk | undefined {
  const dir = resolve(process.env.RECUED_COPILOT_SDK_DIR || join(homedir(), '.recued', 'copilot'));
  const path = join(dir, 'node_modules', '@microsoft', 'copilot-sdk');
  try {
    if (JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')).version !== version) return;
    // npm can skip optional dependencies and still install the JS wrapper.
    const platforms = process.platform === 'linux' ? ['linux', 'linuxmusl'] : [process.platform];
    if (!platforms.some(os => {
      const platform = os + '-' + process.arch;
      const native = join(path + '-' + platform, 'prebuilds', platform);
      return existsSync(join(native, 'runtime.node')) && existsSync(join(native, os === 'win32' ? 'copilot-runtime.exe' : 'copilot-runtime'));
    })) return;
    return createRequire(join(dir, 'package.json'))(path) as CopilotSdk;
  } catch { return; }
}
const allowed = (model: Model) => model.id && model.id !== 'auto' && (!model.policy || model.policy.state === 'enabled');
function providerFailure(data: Event['data']) {
  if (data.statusCode === 402 || data.errorType === 'quota_exceeded' || data.errorCode === 'ai_credit_soft_cap_exhausted') {
    return unavailable('GitHub Copilot usage limit reached.', 402);
  }
  if (data.statusCode === 401 || data.errorType === 'authentication') return unavailable('Reconnect GitHub Copilot.', 401);
  if (data.statusCode === 429 || data.errorType === 'rate_limit') return unavailable('GitHub Copilot is busy. Try again later.', 429);
  return unavailable('GitHub Copilot could not complete this request. Check account access and model availability.');
}

function prompts(messages: LLMMessage[]) {
  const system: string[] = [];
  const turns = [];
  for (const message of messages) {
    const content = message.content_parts?.length ? message.content_parts.map(p => {
      if (p.type !== 'text') throw new LLMError('AI_MODALITY_UNSUPPORTED', 'GitHub Copilot slots support text only.');
      return p.text;
    }).join('\n') : message.content;
    if (message.role === 'system') system.push(content);
    else turns.push({ role: message.role, content });
  }
  const single = turns.length === 1 && turns[0].role === 'user';
  if (!single) system.push('The prompt is a JSON transcript in chronological order. Answer the latest request.');
  return { system, prompt: single ? turns[0].content : JSON.stringify(turns) };
}

export function createCopilotTransport(load: () => CopilotSdk | undefined = installedSdk) {
  async function run<T>(access: string, signal: AbortSignal, task: (client: Client) => Promise<T>): Promise<T> {
    const sdk = load();
    if (!sdk) throw unavailable(setup);
    const dir = await mkdtemp(join(tmpdir(), 'recued-copilot-'));
    let client: Client | undefined;
    let abort: (() => void) | undefined;
    try {
      if (signal.aborted) throw signal.reason;
      const runtime = sdk.RuntimeConnection.forSpawnedStdio({
        workingDirectory: dir, baseDirectory: dir,
        env: { HOME: dir, USERPROFILE: dir, TMPDIR: dir, TEMP: dir, TMP: dir,
          PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      });
      client = new sdk.CopilotClient({ mode: 'empty', runtime, github: { token: access, useLoggedInUser: false } });
      const stopped = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      });
      await Promise.race([stopped, client.start()]);
      return await Promise.race([stopped, task(client)]);
    } catch (error) {
      if (signal.aborted) throw new LLMError('AI_TIMEOUT', 'GitHub Copilot timed out or was cancelled.');
      if (error instanceof LLMError) throw error;
      throw providerFailure((error as {data?: Event['data']})?.data ?? {});
    } finally {
      if (abort) signal.removeEventListener('abort', abort);
      await client?.forceStop().catch(() => {});
      await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }
  const complete: LLMAdapter['complete'] = async (slot, messages, options) => {
    const { system, prompt } = prompts(messages);
    if (options.json) system.push('Return only a JSON ' + (options.json_shape ?? 'object') + '.');
    const signals = options.signal ? [options.signal] : [];
    if (options.timeout_ms !== null) signals.push(AbortSignal.timeout(options.timeout_ms));
    const signal = AbortSignal.any(signals);
    return run(slot.api_key, signal, async client => {
      const model = (await client.listModels()).find(m => allowed(m) && m.id === options.model);
      if (!model) throw unavailable('Choose an enabled model for this GitHub Copilot account.');
      const effort = options.thinking === undefined ? undefined
        : (options.thinking ? ['medium', 'high', 'low'] : ['none', 'minimal', 'low'])
          .find(value => model.supportedReasoningEfforts?.includes(value));
      let input = 0, output = 0, usageReported = false, filtered = false, truncated = false;
      let failure: LLMError | undefined;
      const session = await client.createSession({
        model: model.id, policy: { allowedModels: [model.id] }, enableConfigDiscovery: false,
        tools: { availableTools: [] }, interaction: { autoModeRecovery: false },
        permissions: { onRequest: () => ({ kind: 'denied-no-approval-rule-and-could-not-request-from-user' }) },
        systemMessage: { mode: 'replace', content: system.join('\n\n') || 'Answer the user directly.' },
        ...(effort ? { inference: { reasoningEffort: effort } } : {}),
        events: { onEvent({ type, data }) {
          if (type === 'session.error') failure = providerFailure(data);
          if (type !== 'assistant.usage') return;
          if (![data.inputTokens, data.outputTokens].every(n => Number.isSafeInteger(n) && n! >= 0)) return;
          input += data.inputTokens!;
          output += data.outputTokens!;
          usageReported = true;
          filtered ||= !!data.contentFilterTriggered || data.finishReason === 'content_filter';
          truncated ||= data.finishReason === 'length';
        } },
      });
      if (signal.aborted) throw signal.reason;
      // The SDK controls per-response length. Its max_output_tokens capability
      // describes model capacity and cannot cap a single request.
      const answer = await session.sendAndWait({ prompt, maxToolTurns: 1,
        ...(options.json_schema ? { responseSchema: options.json_schema } : {}),
      }, options.timeout_ms ?? Number.MAX_SAFE_INTEGER).catch(error => { throw failure ?? error; });
      if (failure) throw failure;
      if (!usageReported || (!filtered && !answer?.data.content)) {
        throw new LLMError('AI_RESPONSE_PARSE_FAILED', 'GitHub Copilot did not return a complete answer and usage.');
      }
      return { text: filtered ? '' : answer!.data.content,
        usage: { input_tokens: input, output_tokens: output, total_tokens: input + output, model_id: model.id },
        finish_reason: filtered ? 'content_filter' as const : truncated ? 'length' as const : 'stop' as const };
    });
  };
  const models = (access: string) => run(access, AbortSignal.timeout(20_000), async client =>
    (await client.listModels()).filter(allowed).map(({ id, name }) => ({ id, name: name || id })));
  return { setup, available: () => !!load(), models, complete };
}
export type CopilotTransport = ReturnType<typeof createCopilotTransport>;
