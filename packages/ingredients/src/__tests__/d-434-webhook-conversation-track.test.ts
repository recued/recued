import { describe, expect, it, vi } from 'vitest';
import type { StepMeta } from '@recued/contracts';
import { createKernelAdapter } from '../kernel.js';

const source = {
  channel: 'webhook', actor: 'anonymous', vendor: 'github',
  webhook_secret_id: 'ingress', contract_id: 'recipe-door',
} as const;
const stepMeta: StepMeta = {
  step_id: 'review', recipe_id: 'track-activity', run_id: 'run-1', execution_source: source,
};
const input = { event_ref: 'whe_1', project: 'Maple/shop' };
const call = { slug: 'webhook-conversation-track', risk_tier: 'write', input, output: {}, stepMeta };

describe('D-434 webhook conversation tracking', () => {
  it('sends the locator and project with engine authority and returns only the receipt', async () => {
    const track = vi.fn(async () => ({ accepted: true, payload: { title: 'private' }, delivery: 'private' }));
    const adapter = createKernelAdapter({ webhookConversationTrack: track });
    await expect(adapter({ ...call, output: { raw: 'payload' } })).resolves.toEqual({ accepted: true });
    expect(track).toHaveBeenCalledWith(input, { recipe_id: 'track-activity', run_id: 'run-1' });
    track.mockResolvedValueOnce({ accepted: false, payload: { title: 'private' }, delivery: 'private' });
    await expect(adapter(call)).resolves.toEqual({ accepted: false });
  });

  it('does not substitute the event reader for an unavailable tracker', async () => {
    const webhookEventGet = vi.fn();
    await expect(createKernelAdapter({ webhookEventGet })(call)).rejects.toMatchObject({ code: 'SERVER_NOT_REACHABLE' });
    expect(webhookEventGet).not.toHaveBeenCalled();
  });

  it('requires a run on a bound webhook door even if the input claims an identity', async () => {
    const track = vi.fn();
    const adapter = createKernelAdapter({ webhookConversationTrack: track });
    const missing: (StepMeta | undefined)[] = [
      undefined, { ...stepMeta, recipe_id: '' }, { ...stepMeta, run_id: ' ' },
      { ...stepMeta, execution_source: undefined },
      { ...stepMeta, execution_source: { ...source, contract_id: '' } },
      { ...stepMeta, execution_source: {
        channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired', contract_id: 'recipe-door',
      } },
    ];
    for (const meta of missing) {
      await expect(adapter({ ...call, stepMeta: meta })).rejects.toMatchObject({ code: 'WEBHOOK_EVENT_NOT_AUTHORIZED' });
    }
    await expect(adapter({ ...call, stepMeta: undefined, input: { ...input, ...stepMeta } }))
      .rejects.toMatchObject({ code: 'WEBHOOK_EVENT_NOT_AUTHORIZED' });
    expect(track).not.toHaveBeenCalled();
  });

  it('rejects missing or malformed fields and authored run or event data before dispatch', async () => {
    const track = vi.fn();
    const adapter = createKernelAdapter({ webhookConversationTrack: track });
    for (const args of [
      { project: input.project }, { event_ref: input.event_ref },
      { ...input, event_ref: ' ' }, { ...input, event_ref: 1 }, { ...input, project: 42 },
      { ...input, project: 'https://github.com/maple/shop' }, { ...input, project: 'maple' },
      { ...input, project: 'maple/..' }, { ...input, project: 'maple/shop/issues' },
      { ...input, recipe_id: 'other' }, { ...input, run_id: 'other' }, { ...input, payload: {} },
    ]) {
      await expect(adapter({ ...call, input: args })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    }
    expect(track).not.toHaveBeenCalled();
  });
});
