/** D-177 N.10 (2026-12-27) — a recipe whose AI-written text goes out twice asks twice, in one run. Until then the first
 *  yes sent the first email and the second approval never came: the run waited for the lock its own answer held, and so
 *  did every later approval of this kind, until the server restarted. */
import type { Checkpoint, Commit, ContractSnapshot, ExecutionSource, RecipeDefinition } from '@recued/contracts';
import { createPreflightAnswerHandler } from '@recued/gateway';
import { createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type NotificationSettings, type PendingAsk } from '@recued/notification';
import { createAuditLogStore, createBatchAskStore, createCheckpointStore, createCommitStore, createInMemoryCollection,
  type ActivityEntry, type AuditEntry } from '@recued/storage';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@recued/llm', async (importOriginal) => ({ ...(await importOriginal<typeof import('@recued/llm')>()),
  createDefaultRegistry: () => ({}), createQuotaTracker: () => ({}), executeLLM: async () => ({ result: 'The parcel is on its way.' }) }));

import { createBatchApprovalCoordinator } from '../batch-approval.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { createRecipeStore } from '../recipe-store.js';

const send = (id: string, to: string) => ({ id, op: 'core.mail.send', args: { sender_mail_instance: 'shop', to: [to],
  subject: 'Your parcel', body: '{{step.draft.result}}', body_format: 'text' } });
const TWO_MAILS = { recipe_id: 'two-mails', version: 1, ttl: 60, variables: {}, prefetch_steps: [], output: { sidebar: [] },
  metadata: { name: 'Two mails', description: 'Tells two people where the parcel is.', author: 'test', supported_platforms: ['test'], tags: ['test'] },
  steps: [{ id: 'draft', ingredient: 'ai-summarize', input: { 'llm.data': 'Where is the parcel?' } },
    send('first', 'ann@example.com'), send('second', 'ben@example.com')] } as unknown as RecipeDefinition;

/** What the AI app is allowed. */
const MAY: ContractSnapshot = { contract_id: 'contract-1', contract_version: 'v1', allowed_tools: ['ai-summarize', 'mail-send'],
  approval_required: ['write'], scope_restrictions: [], resolved_at: 0 };

const server = () => {
  const asks = createAskStore(createInMemoryCollection<PendingAsk>());
  const block = createNotificationBlock({ askStore: asks, channels: [createUiChannel({ busSink: () => undefined })],
    settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()) });
  const checkpointStore = createCheckpointStore(createInMemoryCollection<Checkpoint>());
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
  const recipeStore = createRecipeStore('/nonexistent');
  recipeStore.register(TWO_MAILS);
  const manifests = createManifestRegistry();
  manifests.register({ slug: 'ai-summarize', name: 'ai-summarize', description: 'Writes a summary.', author: 'recued-core', kind: 'ai',
    risk_tier: 'read', version: 1, category: 'ai', input: {}, output: { result: 'result' } } as never);
  const sent: string[] = [];
  const resumer = createPreflightResumer({ getExecuteDeps: () => deps, auditLog });
  const approvals = createBatchApprovalCoordinator({ batchAskStore: createBatchAskStore(createInMemoryCollection()), checkpointStore, resumer,
    notifier: block, listUnresolvedAsks: () => block.listUnresolvedAsks(), cancelAsk: (ask_id) => block.cancelAsk(ask_id),
    replaceAsk: (ask_id, take) => block.replaceAsk(ask_id, take) });
  const registerHold = vi.fn(approvals.registerHold);
  const deps = { recipeStore, baseVault: {}, instanceId: 'test', auditLog, checkpointStore, preflightNotifier: block,
    commitStore: createCommitStore(createInMemoryCollection<Commit>()), batchApprovals: { registerHold },
    listSendCapableMailboxes: () => [{ name: 'shop', address: 'shop@example.com', provider: 'Gmail' }],
    // The AI app may still do at each yes what it was allowed to when it asked.
    approvalResumeAuthority: { resolve: ({ execution_source }: { execution_source: ExecutionSource }) =>
      ({ admitted: true, execution_source, contract_snapshot: MAY }) },
    executorConfig: { manifests, llmConfig: { slot_1: { provider: 'openai', model: 'test-model' } }, kernelDispatchers: {
      mailSend: async (input: { to: string[] }) => { sent.push(...input.to);
        return { source_id: 's', message_id: `m${sent.length}`, sent_at: Date.now(), _id: null, _collection: 'data.mail' as const }; } } },
  } as unknown as ExecuteHandlerDeps;
  block.registerAskHandler('gateway.preflight', createPreflightAnswerHandler({ checkpointStore, resumer, batchApprovals: approvals.hooks }));
  /** Yes to the one approval that is open; `false` when none is. A yes that is not done in two seconds is stuck. */
  const yes = async (): Promise<'answered' | 'stuck' | 'none open' | string> => {
    const [ask, ...others] = await asks.listByStatus('open');
    if (ask === undefined) return 'none open';
    expect(others).toEqual([]);
    return Promise.race([block.submitAnswer({ ask_id: ask.ask_id, option: 'approve', via: 'ui' }),
      new Promise<'stuck'>((resolve) => { setTimeout(() => resolve('stuck'), 2_000); })]);
  };
  return { sent, yes, registerHold,
    run: (execution_source: ExecutionSource) => handleExecute(deps, { recipe_id: 'two-mails', config: {}, trigger_source: 'manual', execution_source,
      ...(execution_source.channel === 'mcp' ? { contract_snapshot: MAY } : {}) }) };
};

describe('a run that needs a second approval', () => {
  it.each<[string, ExecutionSource]>([
    ['started by hand', { channel: 'user', actor: 'user_self', user_id: 'owner-1', client_token_id: 'client-1' }],
    ['started by an AI app', { channel: 'mcp', actor: 'contracted_user', agent_id: 'claude-code', tool_call_id: 'call-1',
      mcp_token_id: 'token-1', contract_id: 'contract-1' }],
    ['started by a schedule', { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'two-mails' }],
  ])('%s, gets it after the first yes; each email goes once', async (_how, source) => {
    const s = server();
    expect(await s.run(source)).toMatchObject({ awaiting_approval: true });
    expect(s.sent).toEqual([]);
    expect(await s.yes()).toBe('answered');
    expect(s.sent).toEqual(['ann@example.com']);
    expect(await s.yes()).toBe('answered');
    expect(s.sent).toEqual(['ann@example.com', 'ben@example.com']);
    expect(await s.yes()).toBe('none open');
    // Both went through the approval that grows, the one that stood still.
    expect(await Promise.all(s.registerHold.mock.results.map(({ value }) => value))).toMatchObject([{ kind: 'registered' }, { kind: 'registered' }]);
  }, 20_000);
});
