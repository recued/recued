/** The server's own parts, composed as it composes them and with a real store, for a test of what happens between them: an
 *  AI app's call at the MCP door, a pack's own recipe started by a change, the owner's answer through the notification
 *  block, the run it lets go on. Nothing is replaced and nothing listens on a port. Its packs are given to it by value: this
 *  file goes to the public repository, which has none of the marketplace's (`shipped-pack.ts` reads one for the tests that
 *  stay here). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createRuntimeConfigStore } from '@recued/config';
import { BULK_PACK_INSTALL_PERMISSION, parseBulkPackManifest, type BulkPackManifest, type RecipeDefinition, type RecordsExecutionBinding, type RecordsPackRef } from '@recued/contracts';
import { recordsCatalogSlug } from '@recued/ingredient-authoring';
import type Database from 'better-sqlite3';

import { createBootTrace } from '../../cli/boot-trace.js';
import { createBackgroundServiceRegistry } from '../../composition/bin/wire-background-services.js';
import { createLocalManifestStore } from '../../ingredient-authoring/local-manifest-store.js';
import { handlePacksInstall, prepareRecordsUpdateReview } from '../../pack-install-handler.js';
import { composeAppContext } from '../../serve/compose-app-context.js';
import { composeApprovalAhead } from '../../serve/compose-approval-ahead.js';
import { composeCollectionContext } from '../../serve/compose-collection-context.js';
import { composeExecutionContext, createExecutionLateBoundRefs } from '../../serve/compose-execution-context.js';
import { composeIngressRpcContext } from '../../serve/compose-ingress-rpc-context.js';
import { composeStorageContext } from '../../serve/compose-storage-context.js';
import { unlockServerVault } from './unlocked-vault.js';

const handles: Database.Database[] = [];
const drains: Array<() => Promise<unknown>> = [];
const dirs: string[] = [];
/** For the file's `afterAll`. */
export const closeComposedServers = async (): Promise<void> => {
  for (const drain of drains.splice(0)) await drain().catch(() => {});
  for (const db of handles.splice(0)) { try { db.close(); } catch { /* already closed */ } }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
};

export interface OpenAsk { ask_id: string; status: string; handler_kind: string; handler_payload: Record<string, unknown>; message: { title?: string; text: string; plain?: { title?: string; text: string } }; options: Array<{ id: string; label: string }> }

interface PackFile { version: number; contents: Array<{ type: string; slug: string; version: number }> }
/** A pack as its files hold it, and the recipes it brings. */
export interface PackByValue { readonly manifest: { readonly slug: string; readonly [field: string]: unknown }; readonly recipes: readonly RecipeDefinition[] }

export const composedServer = async (packs: readonly PackByValue[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), 'recued-composed-')); dirs.push(dir);
  const dbPath = join(dir, 'realm.sqlite'), runtimeConfig = createRuntimeConfigStore({});
  const storage = await composeStorageContext({ dbPath,
    bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
    runtimeConfig, vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 } });
  handles.push(storage.db); drains.push(() => storage.drainAuditWrites!());
  const lateBound = createExecutionLateBoundRefs();
  const app = composeAppContext({ db: storage.db, dbPath, envLlmConfig: storage.envLlmConfig,
    gateRegistry: storage.gateRegistry, auditLog: storage.auditLog, eventBus: storage.eventBus,
    serverInstanceId: storage.serverInstanceId, recipeStore: storage.recipeStore, recordsStore: storage.recordsStore,
    pairedInstances: storage.pairedInstances, workEntityStore: storage.workEntityStoreRef, chatLateBound: lateBound,
    executorConfigManifests: storage.manifests } as Parameters<typeof composeAppContext>[0]);
  await unlockServerVault(app.keys!);
  const collection = composeCollectionContext({ db: storage.db, dbPath, runtimeConfig,
    manifests: storage.manifests, baseVault: storage.baseVault, auditLog: storage.auditLog,
    cacheBlobs: app.cacheBlobs, warehouseBus: app.warehouseBus, contactStore: app.contactStoreRef,
    mailFactStore: storage.mailFactStoreRef, gateRegistry: storage.gateRegistry, accountStore: storage.accountStore,
    eventBus: storage.eventBus, keys: app.keys, connectionStore: app.connectionStoreRef,
    workEntityStore: storage.workEntityStoreRef, enrichmentCascade: app.enrichmentCascadeRef,
    ...(app.closingRecordsRef ? { closingRecordsRef: app.closingRecordsRef } : {}) });
  const execution = await composeExecutionContext({ storage, app, collection, baseVault: storage.baseVault,
    lateBound, env: { RECUED_SERVER_NAME: 'Front desk' } });
  lateBound.publishRunSettledSink(app.chatRunSettledSink); // a chat is told what became of a change it asked for
  const backgroundServices = createBackgroundServiceRegistry(); drains.unshift(() => backgroundServices.stopAll());
  const ingress = await composeIngressRpcContext({ dbPath, storage, app, collection, execution, runtimeConfig,
    backgroundServices, getExposureMachine: () => undefined, getWsHandleForLockout: () => undefined });

  const approvalAhead = composeApprovalAhead({ storage, app, execution })!;
  approvalAhead.register();

  // Where an install looks for the packs that another one needs.
  const packDir = join(dir, 'packs'); mkdirSync(packDir);
  for (const { manifest } of packs) writeFileSync(join(packDir, `${manifest.slug}.json`), JSON.stringify(manifest));
  type InstallDeps = Parameters<typeof handlePacksInstall>[0];
  const installDeps = { recipeStore: storage.recipeStore, contractStore: app.contractStoreRef!, localManifestStore: createLocalManifestStore(storage.db!),
    registry: execution.executorConfig.manifests as never, recordsStore: storage.recordsStore!, packDir, now: () => Date.now(),
    ...(execution.reconcileConnectionProfile !== undefined ? { reconcileConnectionProfile: execution.reconcileConnectionProfile } : {}),
    aroundUpdate: approvalAhead.around } as InstallDeps;
  const released = new Map(packs.map(({ manifest }) => [manifest.slug, manifest as unknown as PackFile]));
  const given = new Map(packs.flatMap(({ recipes }) => recipes.map((recipe) => [recipe.recipe_id, recipe] as const)));
  const releasedRecipes = new Map<string, RecipeDefinition>();
  // The store's own copy first: an install takes another object for a second recipe of that name.
  const bundled = (id: string): RecipeDefinition | null => releasedRecipes.get(id) ?? storage.recipeStore.getBundled(id) ?? given.get(id) ?? null;
  installDeps.recipeStore = { ...storage.recipeStore, getBundled: bundled };
  const installAs = async (manifest: BulkPackManifest, more: Record<string, unknown> = {}): Promise<void> => {
    const { result } = await handlePacksInstall(installDeps, { manifest, ...more,
      granted_permissions: [BULK_PACK_INSTALL_PERMISSION, ...(manifest.requires ?? [])], install_scope: { access: 'all' } } as never, manifest.publisher);
    if (!result.ok) throw new Error(`${manifest.slug} did not install: ${JSON.stringify(result.failure)}`);
  };
  const current = (slug: string): PackFile => {
    const file = released.get(slug);
    if (file === undefined) throw new Error(`this server was given no pack "${slug}"`);
    return file;
  };
  const parsed = (file: PackFile): BulkPackManifest => {
    const read = parseBulkPackManifest(file);
    if (!read.ok) throw new Error(read.issues[0]?.message);
    return read.manifest;
  };
  /** Installs one of the packs it was given as the owner does. */
  const install = (slug: string, choices: { chosen_connection?: string } = {}): Promise<void> => installAs(parsed(current(slug)), choices);

  /** The next release of an installed pack, installed as the update it is. A release moves the version its recipes name in
   *  every call to its records; `change` edits a recipe besides. */
  const update = async (slug: string, change: Record<string, (recipe: any) => void> = {}): Promise<void> => {
    const file = structuredClone(current(slug));
    const was = file.version; file.version = was + 1;
    for (const item of file.contents.filter((one) => one.type === 'recipe')) {
      const recipe = JSON.parse(JSON.stringify(bundled(item.slug)).replaceAll(`"expected_version":${was}`, `"expected_version":${was + 1}`));
      change[item.slug]?.(recipe);
      if (JSON.stringify(recipe) === JSON.stringify(bundled(item.slug))) continue;
      item.version = recipe.version = recipe.version + 1;
      releasedRecipes.set(item.slug, recipe);
    }
    released.set(slug, file);
    const manifest = parsed(file);
    const review = await prepareRecordsUpdateReview(installDeps, manifest, async (id) => {
      const recipe = bundled(id);
      return recipe === null ? null : { recipe, publisher_id: manifest.publisher, version: recipe.version };
    });
    await installAs(manifest, review !== null ? { expected_manifest_hash: review.review_hash } : {});
  };
  /** The owner's own write to a pack's records, outside any recipe. */
  const write = async (owner: RecordsPackRef, operation: string, args: Record<string, unknown>) => {
    const catalog = execution.executorConfig.manifests.get(await recordsCatalogSlug(owner))!;
    return storage.recordsStore!.execute({ binding: catalog.surfaces!.records!.executes[operation] as RecordsExecutionBinding,
      principal: 'owner', args });
  };
  /** What the owner is being asked now. */
  const asks = (): OpenAsk[] => (storage.db.prepare('SELECT data FROM pending_asks').all() as Array<{ data: string }>)
    .map((row) => JSON.parse(row.data) as OpenAsk).filter((ask) => ask.status === 'open');
  const answer = (ask: OpenAsk, option: string) => execution.notificationBlock!.submitAnswer({ ask_id: ask.ask_id, option, via: 'ui' });
  return { storage, app, collection, execution, ingress, backgroundServices, approvalAhead, install, update, write, asks, answer };
};
