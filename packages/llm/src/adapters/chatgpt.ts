/** ChatGPT plan grants authorize streamed Responses only. Their tokens must
 * never be passed to a configurable endpoint or to Chat Completions. */
import { LLMError, markOutputLimit, type LLMAdapter, type LLMMessage, type LLMCompletionResult } from '../types.js';
import { OPENAI_OFF_EFFORTS } from '../thinking-switch.js';
import { readBoundedProviderText } from '../provider-http.js';

const render = (message: LLMMessage) => ({
  role: message.role === 'system' ? 'developer' : message.role,
  content: message.content_parts?.length ? message.content_parts.map(part => {
    if (part.type === 'text') return { type: 'input_text', text: part.text };
    const source = part.source;
    const data = source.kind === 'url' ? source.data : 'data:' + source.media_type + ';base64,' + source.data;
    if (part.type === 'image') return { type: 'input_image', image_url: data };
    if (part.type === 'document' && source.kind === 'base64' && source.media_type === 'application/pdf') {
      return { type: 'input_file', filename: 'document.pdf', file_data: data };
    }
    throw new LLMError('AI_MODALITY_UNSUPPORTED', 'ChatGPT plan access accepts text, pictures and PDF documents.');
  }) : message.content,
});

type ResponseEvent = {
  type: string; delta?: string; code?: string;
  response?: {
    model?: string;
    error?: { code?: string };
    incomplete_details?: { reason?: string };
    output?: Array<{ content?: Array<{ type: string; text?: string }> }>;
    usage?: { input_tokens: number; output_tokens: number; total_tokens: number;
      input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } };
  };
};

const rejected = (status: number, code?: string, retry?: string | null): never => {
  const limit = code === 'subscription_sharing_usage_limit_exceeded';
  const permission = code === 'chatpass_v2_scope_not_authorized' || code === 'chatpass_v2_invalid_authorization_context';
  const ms = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : 0;
  const reason = limit ? 'ChatGPT usage limit reached. Check your plan and app limits in ChatGPT Settings → Usage.'
    : code === 'subscription_sharing_user_not_eligible' ? 'This ChatGPT account or workspace is not eligible for plan usage.'
    : code === 'subscription_sharing_usage_unavailable' ? 'ChatGPT cannot check usage right now. Try again later.'
    : permission || status === 401 || status === 403 ? 'ChatGPT declined access. Check plan permissions in Connections.'
    : status === 429 ? 'ChatGPT is rate limiting requests. Try again later.'
    : code === 'model_not_found' ? 'ChatGPT model not found. Choose another model.'
    : 'ChatGPT declined this request (HTTP ' + status + ').';
  throw new LLMError('AI_LLM_UNAVAILABLE', reason, {
    status: limit ? 429 : status, ...(limit ? { account_limit: true } : {}),
    ...(permission ? { grant_disabled: true } : {}),
    ...(Number.isSafeInteger(ms) && ms > 0 ? { retry_after_ms: ms } : {}),
  });
};

function readEvents(raw: string, model: string): LLMCompletionResult {
  let text = '';
  let refused = false;
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') continue;
    const event = JSON.parse(data) as ResponseEvent;
    if (event.type === 'response.output_text.delta') text += event.delta ?? '';
    if (event.type === 'response.refusal.delta' || event.type === 'response.refusal.done') refused = true;
    if (event.type === 'error' || event.type === 'response.failed') rejected(502, event.code ?? event.response?.error?.code);
    if (event.type !== 'response.completed' && event.type !== 'response.incomplete') continue;
    const response = event.response;
    const u = response?.usage;
    if (!u || ![u.input_tokens, u.output_tokens, u.total_tokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
      throw new LLMError('AI_RESPONSE_PARSE_FAILED', 'ChatGPT did not report token usage.');
    }
    const usage = { input_tokens: u.input_tokens, output_tokens: u.output_tokens, total_tokens: u.total_tokens, model_id: model,
      ...(response?.model ? { answered_model: response.model } : {}),
      cache_read_input_tokens: u.input_tokens_details?.cached_tokens, reasoning_tokens: u.output_tokens_details?.reasoning_tokens };
    const parts = response?.output?.flatMap(item => item.content ?? []) ?? [];
    if (!text) text = parts.filter(p => p.type === 'output_text').map(p => p.text ?? '').join('');
    if (refused || parts.some(p => p.type === 'refusal') || response?.incomplete_details?.reason === 'content_filter') {
      return { text: '', usage, finish_reason: 'content_filter' };
    }
    // An incomplete event can follow a perfectly formed text or JSON delta.
    // Never deliver that partial result to a scheduled action.
    if (event.type === 'response.incomplete') {
      const error = new LLMError('AI_RESPONSE_PARSE_FAILED', 'ChatGPT returned an incomplete response.', { usage });
      throw response?.incomplete_details?.reason === 'max_output_tokens' ? markOutputLimit(error, 'length', usage) : error;
    }
    if (!text) throw new LLMError('AI_RESPONSE_PARSE_FAILED', 'ChatGPT returned no text.', { usage });
    return { text, usage, finish_reason: 'stop' };
  }
  throw new LLMError('AI_RESPONSE_PARSE_FAILED', 'ChatGPT stopped before confirming completion.');
}

export const completeChatGpt: LLMAdapter['complete'] = async (slot, messages, options) => {
  if (slot.provider !== 'openai' || slot.base_url || !slot.api_key) throw new LLMError('AI_LLM_UNAVAILABLE', 'Invalid ChatGPT destination.');
  const signals = options.signal ? [options.signal] : [];
  if (options.timeout_ms !== null) signals.push(AbortSignal.timeout(options.timeout_ms));
  const signal = AbortSignal.any(signals);
  const body = {
    model: options.model, input: messages.map(render), stream: true, store: false,
    ...(options.thinking !== undefined ? { reasoning: { effort: options.thinking ? 'medium'
      : OPENAI_OFF_EFFORTS[options.thinking_step ?? 0] ?? 'low' } } : {}),
    ...(options.json && options.json_shape !== 'array' ? { text: { format: options.json_schema
      ? { type: 'json_schema', name: 'recued_response', strict: true, schema: options.json_schema }
      : { type: 'json_object' } } } : {}),
  };
  try {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', redirect: 'error', signal, body: JSON.stringify(body),
      headers: { authorization: 'Bearer ' + slot.api_key, 'content-type': 'application/json', accept: 'text/event-stream' },
      ...(options.dispatcher ? { dispatcher: options.dispatcher } : {}),
    });
    const text = await readBoundedProviderText(response);
    if (!response.ok) {
      let error: { code?: string; param?: string } | undefined;
      try { error = JSON.parse(text)?.error; } catch { /* no untrusted body on the error surface */ }
      if (response.status === 400 && ['reasoning.effort', 'text.format', 'text.format.schema'].includes(error?.param ?? '')) {
        throw new LLMError('AI_LLM_UNAVAILABLE', 'Unsupported parameter: ' + (error?.param === 'reasoning.effort'
          ? 'reasoning_effort' : 'response_format json_schema'), { status: 400 });
      }
      rejected(response.status, error?.code, response.headers.get('retry-after'));
    }
    return readEvents(text, options.model);
  } catch (error) {
    if (error instanceof LLMError) throw error;
    if (signal.aborted) throw new LLMError('AI_TIMEOUT', options.signal?.aborted ? 'LLM call was cancelled' : 'ChatGPT timed out.');
    throw new LLMError('AI_LLM_UNAVAILABLE', 'LLM call failed while reading the ChatGPT response.');
  }
};
