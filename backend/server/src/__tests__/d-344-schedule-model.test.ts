/** D-344 slice D — a scheduled prompt picks its model, as the chat's picker offers it, and its runs
 *  use it. The owner: "for schedule-prompt we never allow user to pick the slot as it should". Through
 *  the real schedules, queue and orchestrator, as `prompt-schedules.test.ts` drives them. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatModelSourceId, InternalToolRegistry } from '@recued/contracts';

import { aiAccountEndpoint } from '@recued/contracts';
import { createQuotaTracker, describeLLMAvailability, LLMError, matchLLM } from '@recued/llm';
import { promptModelOptions, scheduledModelIssue } from '../prompt-schedule-models.js';
import { createChatOrchestrator, type ChatTurnInput } from '../chat-orchestrator.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import { accountPoolForSchedule, chatCandidateSlots } from '../chat-context-budget.js';
import { createPromptSchedules } from '../prompt-schedules.js';
import { createSqliteChatPlanStore } from '../storage/chat-plan-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const NOW = Date.parse('2026-11-06T12:00:00Z');
const cleanup: Array<() => void> = [];
afterEach(() => { for (const fn of cleanup.splice(0).reverse()) fn(); });
const recurring = { title: 'Weekly review', prompt: 'Review what I finished this week.', mode: 'recurring' as const,
  time_zone: 'UTC', cron_expression: '0 9 * * 1' };

const fixture = () => {
  const db = new Database(':memory:'); db.pragma('foreign_keys = ON'); ensureChatSchema(db);
  const store = createChatStore(db);
  const plans = createSqliteChatPlanStore(db);
  const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const raw = createChatOrchestrator({ chatStore: store, registry,
    selfSignature: { server_kind: 'recued', version: 'test', instance_id: 'schedule-model' } });
  const inputs: ChatTurnInput[] = [];
  const run = async (input: ChatTurnInput) => { inputs.push(input); return raw.runTurn(input); };
  const orchestrator = withQueuedChatTurns({ ...raw, runTurn: run }, { db, store, pollMs: 10 });
  const queue = orchestrator.turnQueue!;
  // The live configuration's answer for a source, as the composition root reads it.
  const modelPrefFor = vi.fn((source_id: ChatModelSourceId): { current: 'byok' | 'free_pool'; model_hint?: 'quality' | 'fast' } =>
    source_id === 'free_pool' ? { current: 'free_pool' } : { current: 'byok', model_hint: source_id === 'slot_2' ? 'quality' : 'fast' });
  const service = createPromptSchedules({ db, store, instanceId: 'schedule-model', queue, runTurn: run, now: () => NOW,
    readPlans: (session, turn) => plans.listForTurn(session, turn), modelPrefFor });
  orchestrator.promptSchedules = service;
  cleanup.push(() => db.close(), () => queue.close());
  const settled = (session: string) => vi.waitFor(async () => {
    const turns = (await queue.snapshot(session)).turns;
    expect(turns.length).toBeGreaterThan(0);
    expect(turns.some(t => ['queued', 'running', 'cancelling'].includes(t.status))).toBe(false);
  });
  return { service, store, inputs, settled, modelPrefFor };
};

describe('D-344 slice D — a scheduled prompt\'s model', () => {
  it('is saved with the schedule, named on every read, changed and cleared by an edit', async () => {
    const f = fixture();
    const plain = (await f.service.create(recurring, 'plain'))!;
    expect(plain.model_source_id).toBeNull();
    const chosen = (await f.service.create({ ...recurring, model_source_id: 'slot_2' }, 'chosen'))!;
    expect(chosen.model_source_id).toBe('slot_2');
    expect((await f.service.get(chosen.schedule_id)).model_source_id).toBe('slot_2');
    const freed = (await f.service.update({ schedule_id: chosen.schedule_id, expected_revision: chosen.revision,
      model_source_id: 'free_pool' }))!;
    expect(freed.model_source_id).toBe('free_pool');
    // An edit that leaves it alone keeps it.
    const retitled = (await f.service.update({ schedule_id: chosen.schedule_id, expected_revision: freed.revision, title: 'Review' }))!;
    expect(retitled.model_source_id).toBe('free_pool');
    const cleared = (await f.service.update({ schedule_id: chosen.schedule_id, expected_revision: retitled.revision,
      model_source_id: null }))!;
    expect(cleared.model_source_id).toBeNull();
  });

  it('refuses a model that is not a slot, the free pool or the chat\'s default, and the preview says it takes one', async () => {
    const f = fixture();
    await expect(f.service.create({ ...recurring, model_source_id: 'slot_9' }, 'bad')).rejects.toThrow(/Model must be/);
    const { title: _title, prompt: _prompt, ...timing } = recurring;
    expect(f.service.preview(timing)).toMatchObject({ model_choice_available: true });
  });

  it('reads a conversation override only for its own schedule and keeps a removed slot pinned on dispatch', async () => {
    const f = fixture();
    const chosen = (await f.service.create({ ...recurring, model_source_id: 'slot_2' }, 'removed'))!;
    f.store.setModelPref(chosen.session_id, { current: 'byok', source_id: 'slot_1' });
    expect((await f.service.list(chosen.session_id))[0]?.chat_model_override).toBe('slot_1');
    expect(await f.service.modelRoutes()).toEqual([{
      title: recurring.title, enabled: true, model_source_id: 'slot_2', chat_model_override: 'slot_1',
    }]);
    f.modelPrefFor.mockReturnValueOnce({ current: 'byok' });
    await f.service.runNow({ schedule_id: chosen.schedule_id, expected_revision: chosen.revision, submission_id: 'missing' });
    await f.settled(chosen.session_id);
    expect(f.inputs.at(-1)!.model_pref).toEqual({ current: 'byok', source_id: 'slot_2' });
    f.store.clearModelPref(chosen.session_id);
    expect((await f.service.list())[0]?.chat_model_override).toBeUndefined();
  });

  it('keeps an explicit connected pool choice on the queued occurrence, excluding all key slots and unrelated pool entries', async () => {
    const f = fixture();
    const chosen = (await f.service.create({ ...recurring, model_source_id: 'account_pool' }, 'connected'))!;
    expect((await f.service.get(chosen.schedule_id)).model_source_id).toBe('account_pool');
    await f.service.runNow({ schedule_id: chosen.schedule_id, expected_revision: chosen.revision, submission_id: 'connected' });
    await f.settled(chosen.session_id);
    const turn = f.inputs.at(-1)!;
    expect(turn.scheduled_prompt?.account_pool).toBe(true);
    expect(f.modelPrefFor).not.toHaveBeenCalled();
    const key = { type: 'api' as const, id: 'free', provider: 'openai' as const, model: 'key-model',
      speed: 'fast' as const, supports_json: true, api_key: 'key', enabled: true };
    const paid = { ...key, id: 'plan', api_key: '', model: 'plan-model', ai_connection_id: 'account' };
    const config = { slot_1: key, free_pool: [key, paid, { ...paid, id: 'disabled', enabled: false }] };
    expect(chatCandidateSlots(config, { layer: 'byok', account_pool: true }).map(s => s.model)).toEqual(['plan-model']);
    expect(chatCandidateSlots(config, { layer: 'free_pool' }).map(s => s.model)).toEqual(['key-model']);
    expect(accountPoolForSchedule({ slot_1: key, free_pool: [key] })).toEqual({ free_pool: [] });
  });

  it('a run takes the schedule\'s model as the turn\'s, read when it starts; one with none takes the chat\'s default', async () => {
    const f = fixture();
    const chosen = (await f.service.create({ ...recurring, model_source_id: 'slot_2' }, 'run-chosen'))!;
    await f.service.runNow({ schedule_id: chosen.schedule_id, expected_revision: chosen.revision, submission_id: 'first' });
    await f.settled(chosen.session_id);
    expect(f.modelPrefFor).toHaveBeenCalledWith('slot_2');
    expect(f.inputs.at(-1)!.model_pref).toEqual({ current: 'byok', model_hint: 'quality', source_id: 'slot_2' });
    const plain = (await f.service.create(recurring, 'run-plain'))!;
    await f.service.runNow({ schedule_id: plain.schedule_id, expected_revision: plain.revision, submission_id: 'second' });
    await f.settled(plain.session_id);
    expect(f.inputs.at(-1)!.model_pref).toBeUndefined();
  });
});

describe('schedule model availability and failure attribution', () => {
  const shared = { type: 'api' as const, id: 'pool-private-id', ...aiAccountEndpoint('openrouter'), model: 'org/large',
    api_key: '', speed: 'fast' as const, supports_json: true, enabled: true, ai_connection_id: 'shared-private-id' };
  const other = { ...shared, id: 'other-entry', ai_connection_id: 'other-private-id', model: 'org/small:free' };
  const key = { ...shared, id: 'key-entry', model: 'free-key', api_key: 'private-key', ai_connection_id: undefined };

  it('shows one account across models and separates a second account with the same provider, without credentials', () => {
    const label = vi.fn((id: string) => id === shared.ai_connection_id ? 'Work' : 'Personal');
    const quota = createQuotaTracker();
    quota.recordUsage('slot_1', 3);
    const options = promptModelOptions({ slot_1: { ...shared, model: 'org/quick', daily_budget_tokens: 3 }, slot_2: other,
      free_pool: [shared, other, key, { ...shared, id: 'off', enabled: false }] }, quota, 'slot_2', label);
    expect(options.slot_1).toEqual({ model: 'org/quick', provider: 'OpenRouter', account: 'Work', status: 'daily_limit' });
    expect(options.slot_2).toEqual({ model: 'org/small:free', provider: 'OpenRouter', account: 'Personal', status: 'ready' });
    expect(options.account_pool.map(s => s.account)).toEqual(['Work', 'Personal']);
    expect(options.free_pool.map(s => s.model)).toEqual(['org/small:free', 'free-key']);
    expect(label).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(options)).not.toMatch(/private-|https:|api_key|connection_id/);
  });

  it('attributes actual matcher refusals only to the pinned route and distinguishes daily limits from throttling', () => {
    const quota = createQuotaTracker();
    const config = { slot_1: { ...shared, ai_connection_status: 'limited' as const }, slot_2: { ...key, daily_budget_tokens: 10 } };
    const refusal = (pinSlot: 'slot_1' | 'slot_2') => {
      const availability = describeLLMAvailability({ config, quota, tabProbe: async () => new Set() });
      try {
        matchLLM({ requires: { speed: 'fast' }, forceLayer: 'byok', allowUpgrade: false, pinSlot },
          { config, availability, quota, strategy: 'round_robin' });
      } catch (error) {
        expect(error).toBeInstanceOf(LLMError);
        return scheduledModelIssue(error, config, quota, false, undefined);
      }
      throw Error('A blocked slot escaped its pin');
    };
    expect(refusal('slot_1')).toBe('account_limit');
    quota.markRateLimited('slot_2');
    expect(refusal('slot_2')).toBeUndefined();
    quota.recordUsage('slot_2', 10);
    expect(refusal('slot_2')).toBe('daily_limit');
  });

  it('requires a fully blocked pool before dispatch and checks only the actual account after a refusal', () => {
    const quota = createQuotaTracker();
    const expired = { ...other, ai_connection_status: 'reconnect' as const };
    const config = { free_pool: [shared, expired, key] };
    const refused = new LLMError('AI_LLM_UNAVAILABLE', 'network');
    const none = new LLMError('AI_LLM_UNAVAILABLE', 'no match', { forceLayer: 'any' });
    expect(scheduledModelIssue(none, config, quota, true, undefined)).toBeUndefined();
    const blocked = { free_pool: [{ ...shared, ai_connection_status: 'limited' as const }, expired, key] };
    expect(scheduledModelIssue(none, blocked, quota, true, undefined)).toBe('mixed');
    expect(scheduledModelIssue(refused, blocked, quota, true, undefined)).toBeUndefined();
    const status = (id: string) => id === other.ai_connection_id ? 'reconnect' as const : 'connected' as const;
    expect(scheduledModelIssue(refused, config, quota, true, shared, status)).toBeUndefined();
    expect(scheduledModelIssue(refused, config, quota, true, other, status)).toBe('reconnect');
  });
});
