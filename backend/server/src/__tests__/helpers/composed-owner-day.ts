/**
 * The server's own storage, app and collection contexts, its vault unlocked, as the chat and the app reach them: their work
 * dispatchers, reminders, mail items and day records, wired by the server and not by the test (D-343 §10.62, §10.63).
 */
import { join } from 'node:path';
import { createRuntimeConfigStore } from '@recued/config';
import { shiftAssetDate, type AssetRule, type ExecutionSource, type MailFactThing } from '@recued/contracts';
import type { ChatToolHandlerDeps } from '../../chat-tool-handlers.js';
import { createBootTrace } from '../../cli/boot-trace.js';
import { takeBackDays } from '../../episode-record-tool.js';
import { composeAppContext } from '../../serve/compose-app-context.js';
import { composeCollectionContext } from '../../serve/compose-collection-context.js';
import { composeStorageContext } from '../../serve/compose-storage-context.js';
import { createExecutionLateBoundRefs } from '../../serve/compose-execution-context.js';
import { createAssetOccurrenceStore } from '../../storage/asset-occurrence-store.js';
import type { WorkEntityCrudRpcDeps } from '../../work-entity-crud-handler.js';
import { createWorkEntityResolver } from '../../work-entity-resolver.js';
import { unlockServerVault } from './unlocked-vault.js';

export const yearly = (id: string, title: string, field: string): AssetRule => ({ id, title, enabled: true, muted: false, pinned: false, consequence: 'routine',
  expiry_policy: 'escalate_overdue', when: { kind: 'interval', field, every: { amount: 12, unit: 'months' } },
  reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [{ amount: 1, unit: 'months' }], on_day: true } });
const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'user-1' };
/** The owner's own chat before they are asked, and after their yes. */
export const inChat = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner } as never;
export const approved = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, owner_approved: true } as never;

/** The server's own contexts, its vault unlocked (as `d-342-pursuit-pause-composed.test.ts` composes them). `hidden` names what
 *  is private, and `off` the switches turned off. */
export const composedOwnerDay = async (dir: string, hidden: ReadonlySet<string> = new Set(), off: ReadonlySet<string> = new Set()) => {
  const dbPath = join(dir, 'server.db'); const runtimeConfig = createRuntimeConfigStore({});
  const storage = await composeStorageContext({ dbPath, runtimeConfig,
    bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
    vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 } });
  const app = composeAppContext({ db: storage.db, dbPath, envLlmConfig: storage.envLlmConfig, gateRegistry: storage.gateRegistry,
    auditLog: storage.auditLog, eventBus: storage.eventBus, serverInstanceId: storage.serverInstanceId, recipeStore: storage.recipeStore,
    pairedInstances: storage.pairedInstances, workEntityStore: storage.workEntityStoreRef, chatLateBound: createExecutionLateBoundRefs() });
  await unlockServerVault(app.keys!);
  const collection = composeCollectionContext({ db: storage.db, dbPath, runtimeConfig, manifests: storage.manifests,
    baseVault: storage.baseVault, auditLog: storage.auditLog, cacheBlobs: app.cacheBlobs, warehouseBus: app.warehouseBus,
    contactStore: app.contactStoreRef, mailFactStore: storage.mailFactStoreRef, gateRegistry: storage.gateRegistry,
    accountStore: storage.accountStore, eventBus: storage.eventBus, keys: app.keys, connectionStore: app.connectionStoreRef,
    workEntityStore: storage.workEntityStoreRef, enrichmentCascade: app.enrichmentCascadeRef,
    ...(app.closingRecordsRef ? { closingRecordsRef: app.closingRecordsRef } : {}), ...(app.mailFactsRef ? { mailFactsRef: app.mailFactsRef } : {}) });
  const work = storage.workEntityStoreRef!; const closing = app.closingRecordsRef!.current!; const today = closing.today();
  const ago = (days: number): string => shiftAssetDate(today, { amount: days, unit: 'days' }, -1);
  // As `compose-listeners.ts` hands the chat and the app theirs.
  const crud: WorkEntityCrudRpcDeps = { store: work, resolver: createWorkEntityResolver(work), dispatchers: collection.workEntityDispatchers!,
    takeBackDays: (commitment) => takeBackDays(deps, { collection: 'commitment', id: commitment.id }, commitment.statement) };
  const facts = app.mailFactsRef!.current!;
  const deps: ChatToolHandlerDeps = { getWorkEntityCrudDeps: () => crud, now: () => Date.now(), getClosingRecords: () => closing, getMailFacts: () => facts,
    getSituationAccess: () => ({ isPrivate: ({ ref }: { ref: { id: string } }) => hidden.has(ref.id), read: async () => ({ clusters: [] }), closingTasks: () => [] }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOwnerGoverned: () => true,
      isOpGranted: (_source: ExecutionSource, op?: string) => op === undefined || !off.has(op) }) } as unknown as ChatToolHandlerDeps;
  const rows = createAssetOccurrenceStore(storage.db);
  const promise = async (statement: string, patch: Record<string, unknown> = {}) =>
    (await crud.dispatchers.commitmentCreate({ direction: 'outbound', statement, derivation: 'user_declared', ...patch } as never)).commitment.id;
  /** A thing last seen to 350 days ago on each of its yearly clocks, and the open reminder of each. */
  const thing = async (name: string, rules: readonly AssetRule[], fields: Record<string, unknown> = {}) => {
    const asset = work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name,
      dates: Object.fromEntries(rules.flatMap((rule) => rule.when.kind === 'interval' ? [[rule.when.field, ago(350)]] : [])), rules, ...fields } as never, Date.now());
    await collection.assetOccurrences!.reconcileAsset(asset.id);
    const made = rows.byAsset(asset.id);
    return { id: asset.id, reminders: rules.map((rule) => made.find((row) => row.rule_id === rule.id)!.commitment_id!), dates: () => work.readAsset(asset.id)!.dates,
      /** Its reminders that are open, whichever they are. */
      open: () => rows.byAsset(asset.id).filter((row) => !row.replaced && row.commitment_id && work.readCommitment(row.commitment_id)?.lifecycle_state === 'pending')
        .map((row) => row.commitment_id!) };
  };
  /** A bill, a reservation or a parcel read from the owner's mail. */
  const mailed = (thing_id: string, type: string, variables: Record<string, unknown>) => { const at = Date.now() - 86_400_000;
    storage.mailFactStoreRef!.saveThing({ thing_id, type, identity_keys: [`${type}:${thing_id}`], variables, passes: {}, variable_email_at: {}, last_email_at: at,
      missing: [], complete: true, created_at: at, updated_at: at } as MailFactThing); };
  return { storage, collection, bus: app.warehouseBus, work, crud, deps, closing, facts, rows, today, ago, promise, thing, mailed, state: (id: string) => work.readCommitment(id)?.lifecycle_state };
};
