/** A run that sends an email, asked by an AI app or the owner's chat, through `handleExecute`, the real notification
 *  block, the resumer and the answer handler (D-402 ruling 19). Only the sending itself is a stub. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import Database from 'better-sqlite3';
import { expect, vi } from 'vitest';
import { opGrantEntry, OWNER_CONTRACT_ID, RUN_QUESTION_ASK_KIND, type Checkpoint, type Commit, type ExecutionSource, type RecipeDefinition } from '@recued/contracts';
import { registerPreflightHandler } from '@recued/gateway';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type NotificationSettings, type PendingAsk,
} from '@recued/notification';
import {
  createAuditLogStore, createCommitStore, createInMemoryCollection,
  type ActivityEntry, type AuditEntry, type CheckpointStore,
} from '@recued/storage';

import { createAskCardDetailResolver, heldCheckpointDetails } from '../ask-card-held-op-details.js';
import type { DeferredHold } from '../chat-gather.js';
import { buildResolverDeps } from '../composition/bin/wire-reception-inbox-deps.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { resolveArgEditSchema } from '../preflight-arg-schema-resolver.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { createRecipeStore } from '../recipe-store.js';
import { registerRunQuestionHandler } from '../run-question.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractStore } from '../storage/contract-store.js';
import { createTriggerPreapprovalStore } from '../storage/trigger-preapproval-store.js';

/** The shipped "Send a composed email": one step, every value one of the run's settings. */
export const COMPOSED = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../../community/recipes/send-composed-mail.json'), 'utf8')) as RecipeDefinition;
export const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner-1', turn_id: 't1' } as ExecutionSource;
export const APP: ExecutionSource = { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent-1', tool_call_id: 'tc-1',
  mcp_token_id: 'mcp-token-1', contract_id: 'k-claude' } as ExecutionSource;
/** The app's contract: both recipes ticked. `data` is what its switches allow of the owner's data, as the server
 *  derives it (`resolveContractScopeRestrictions`): empty once every collection is on. */
const snapshotOf = ({ data, tools }: { readonly data: readonly string[]; readonly tools: readonly string[] }) => ({ contract_id: 'k-claude', contract_version: 'v1',
  allowed_tools: ['mail-send', 'recued-core/send-composed-mail', 'recued-core/write-to-people', ...tools],
  approval_required: ['write', 'admin'], scope_restrictions: data, resolved_at: Date.now() });
export const EMAIL = { to: ['dana@example.com'], subject: 'Your table on Friday', body: 'Hi Dana,\n\nYour table for six is booked for 7 pm on Friday.\n\nJuniper Kitchens' };

export const recipeOf = (steps: unknown[], variables: Record<string, unknown> = { to: [], subject: '', body: '' }): RecipeDefinition => ({
  recipe_id: 'write-to-people', version: 1, ttl: 60,
  metadata: { name: 'Write to people', description: 'Writes to people.', author: 'test', supported_platforms: ['test'] },
  variables, prefetch_steps: [], steps, output: { sidebar: [] },
} as unknown as RecipeDefinition);
/** A step that sends an email from "work". */
export const send = (id: string, args: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ id, op: 'core.mail.send', args: { sender_mail_instance: 'work', subject: 'Hello', body: 'Hi', ...args }, ...extra });

/** The gate a server checks an app's action switches by, for a contract that allows these of its own; what its recipes'
 *  steps do is allowed by the recipes. */
export const onlyActions = (...ops: string[]): Partial<ExecuteHandlerDeps> => {
  const store = createContractStore(new Database(':memory:'));
  const definitionStore = createContractDefinitionStore(store, { newId: () => 'k-claude' });
  definitionStore.mint({ minted_by: 'user:1', display_name: 'Claude',
    scope: { channels: ['mcp'], actors: ['contracted_user'], operation_ids: ['core.preapproval.request'] } });
  const grantEntryStore = createContractGrantEntryStore(store);
  for (const op of ops) grantEntryStore.set('k-claude', opGrantEntry(op), true, Date.now());
  return { opAdmissionGate: createOpAdmissionGate({ grantEntryStore, definitionStore }) };
};

/** The same gate, with these switched off by the owner for their own runs: under Self (you) on the Contracts page. */
export const offForTheOwner = (...ops: string[]): Partial<ExecuteHandlerDeps> => {
  const store = createContractStore(new Database(':memory:'));
  const grantEntryStore = createContractGrantEntryStore(store);
  for (const op of ops) grantEntryStore.set(OWNER_CONTRACT_ID, opGrantEntry(op), false, Date.now());
  return { opAdmissionGate: createOpAdmissionGate({ grantEntryStore, definitionStore: createContractDefinitionStore(store) }) };
};

export const mailRunFixture = (recipe: RecipeDefinition = COMPOSED, over: Partial<ExecuteHandlerDeps> = {}) => {
  /** What the app's contract allows of the owner's data, and any more tools; a test changes it as the owner's switches would. */
  const contract: { data: readonly string[]; tools: readonly string[] } = { data: [], tools: [] };
  const db = new Database(':memory:');
  // As a server boots: Recued's own tools, and nothing installed.
  const manifests = createManifestRegistry();
  const mailSend = vi.fn(async (_input: Record<string, unknown>) => ({ source_id: 's', message_id: '<m@example.com>', sent_at: 1_700_000_000_000, _id: null, _collection: 'data.mail' as const }));
  const recipeStore = createRecipeStore('/nonexistent');
  recipeStore.register(recipe);
  const triggerPreapprovals = createTriggerPreapprovalStore(db);
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
  const askStore = createAskStore(createInMemoryCollection<PendingAsk>());
  const block = createNotificationBlock({ askStore, channels: [createUiChannel({ busSink: () => undefined })],
    settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()) });
  const rows = new Map<string, Checkpoint>();
  const checkpointStore = {
    write: vi.fn(async (c: Checkpoint) => { rows.set(c.checkpoint_id, c); }),
    get: vi.fn(async (id: string) => rows.get(id) ?? null),
    delete: vi.fn(async (id: string) => { rows.delete(id); }),
    listByRun: vi.fn(async (r: string) => [...rows.values()].filter((c) => c.run_id === r)),
    list: vi.fn(async () => [...rows.values()]), size: vi.fn(async () => rows.size),
  } as unknown as CheckpointStore;
  // As `compose-execution-context.ts` and `compose-listeners.ts` read them: nothing installed, so a built-in's own
  // manifest names its fields.
  const installed = buildResolverDeps({ listManifests: () => [] } as never);
  const reading = {
    resolveArgEditSchema: (id: string, args: Record<string, unknown>) => resolveArgEditSchema(id, args, installed),
    lookupRequestSchema: (id: string) => installed.lookupOperation(id)?.request_schema,
  };
  const deps = {
    recipeStore, baseVault: {}, instanceId: 'd-402-19',
    executorConfig: { manifests, kernelDispatchers: { mailSend } },
    commitStore: createCommitStore(createInMemoryCollection<Commit>()),
    checkpointStore, auditLog, preflightNotifier: block, triggerPreapprovals,
    ownerTimeZone: () => 'UTC',
    aiAppNameOf: () => 'Claude',
    listSendCapableMailboxes: () => [{ name: 'work', address: 'office@juniperkitchens.example', provider: 'IMAP' }],
    heldCallDetails: (checkpoint: Checkpoint, zone: string | undefined) => heldCheckpointDetails(reading as never, zone, checkpoint, { hideSecrets: true }),
    approvalResumeAuthority: { resolve: ({ execution_source }: { execution_source: ExecutionSource }) => ({ admitted: true, execution_source, contract_snapshot: snapshotOf(contract) }) },
    ...over,
  } as unknown as ExecuteHandlerDeps;
  const resumer = createPreflightResumer({ getExecuteDeps: () => deps, auditLog });
  registerPreflightHandler(block, { checkpointStore, resumer });
  registerRunQuestionHandler(block as never, { checkpointStore, resumer, store: triggerPreapprovals });
  const card = createAskCardDetailResolver({ ...reading, getCheckpoint: async (id: string) => rows.get(id) ?? null,
    getAnchor: (run_id: string) => auditLog.get(run_id), timeZone: 'UTC' } as never);
  const run = (config: Record<string, unknown>, source: ExecutionSource = APP, defer_ask?: (hold: DeferredHold) => boolean) => handleExecute(deps, {
    recipe_id: recipe.recipe_id, trigger_source: source.channel === 'mcp' ? 'mcp' : 'chat', execution_source: source, config,
    ...(source.channel === 'mcp' ? { contract_snapshot: snapshotOf(contract) } : {}),
  } as Parameters<typeof handleExecute>[1], defer_ask !== undefined ? { defer_ask } : undefined);
  const asked = async () => { const [ask] = await askStore.listByStatus('open'); return ask!; };
  const question = async (config: Record<string, unknown> = {}, source: ExecutionSource = APP) => {
    const held = await run(config, source);
    expect(held.awaiting_approval, JSON.stringify(held.errors)).toBe(true);
    const ask = await asked();
    expect(ask.handler_kind).toBe(RUN_QUESTION_ASK_KIND);
    return ask;
  };
  const answer = async (option: string) => block.submitAnswer({ ask_id: (await asked()).ask_id, option, via: 'ui' });
  return { deps, block, run, asked, question, answer, card, mailSend, rows, contract, auditLog, askStore };
};
