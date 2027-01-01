/** D-446 — what an owner has set up, as far as a point may ask whom it concerns.
 *
 *  Read at the first start of a version that brings points, and only the parts that one of them asks for. Names are what the
 *  owner knows a thing by. ⛔ Nothing secret: of a connection its name, its service and its address. */

import type Database from 'better-sqlite3';

import type { Goal } from '@recued/contracts';
import type { LLMConfig, LLMSlot } from '@recued/llm';

import { createCircuitBreakerStore } from '../auto-run-scheduler.js';
import type { DishStore } from '../dish-store.js';
import type { GoalStore } from '../goals/goal-store.js';
import { listInstalledPacks } from '../pack-inventory.js';
import type { RecipeStore } from '../recipe-store.js';
import { createScheduleStore } from '../schedule-store.js';
import { resolveConnectionVendor, type ConnectionStoreSqlite } from '../storage/connection-store.js';
import type { ContractStore } from '../storage/contract-store.js';
import type { MailFactStore } from '../storage/mail-fact-store.js';
import type { SellerStore } from '../storage/seller-store.js';
import { createEventTriggersStore } from '../triggers/store.js';

export interface OwnedRecipe {
  readonly id: string;
  readonly name: string;
  /** Written or changed by the owner, not as a pack or the marketplace gave it. */
  readonly own: boolean;
  /** The recipe as it is saved, to look for an action in. */
  readonly json: string;
  /** The events that start it, as they are switched on. */
  readonly starts_on: readonly string[];
  /** What the owner saved for it, one record for each of its dishes. */
  readonly saved: readonly Readonly<Record<string, unknown>>[];
}

export interface OwnedConnection {
  readonly name: string;
  /** The service, such as `hubspot`; empty where none is saved beside it. */
  readonly service: string;
  readonly host: string;
}

export type OwnedModel = Pick<LLMSlot, 'provider' | 'model' | 'base_url'>;

export interface OwnerSetup {
  recipes(): readonly OwnedRecipe[];
  /** The slugs of the installed packs, an authored one beside a generated one. */
  packs(): ReadonlySet<string>;
  /** Accounts that Recued calls; not the ones it only sends messages with. */
  connections(): readonly OwnedConnection[];
  /** Those the owner has not ended. */
  goals(): readonly Goal[];
  /** The names of automations that Recued switched off because they failed. */
  stoppedAutomations(): readonly string[];
  /** The owner's templates for emails whose words mean a value. */
  wordTemplates(): readonly string[];
  /** Whether something of this kind was read from their mail. */
  hasMailFacts(type: string): boolean;
  hasCustomers(): boolean;
  /** Whether an action was ever stopped before it ended. */
  hasStoppedActions(): boolean;
  /** The models that may write in Chat: the two in the settings, and the free ones. */
  chatModels(): readonly OwnedModel[];
  /** Every model they set up, those for search and speech too. */
  models(): readonly OwnedModel[];
}

export interface OwnerSetupSources {
  readonly db: Database.Database;
  readonly recipeStore: Pick<RecipeStore, 'listStored'>;
  readonly dishStore: Pick<DishStore, 'list'>;
  readonly goalStore: Pick<GoalStore, 'states' | 'get'>;
  readonly connectionStore: Pick<ConnectionStoreSqlite, 'list'> | undefined;
  readonly contractStore: ContractStore | undefined;
  readonly sellerStore: Pick<SellerStore, 'listCustomers'> | undefined;
  readonly mailFactStore: Pick<MailFactStore, 'listTemplates' | 'factsState'> | undefined;
  readonly llmConfig: () => LLMConfig | undefined;
}

const once = <T>(read: () => T): (() => T) => {
  let kept: { readonly value: T } | undefined;
  return () => (kept ??= { value: read() }).value;
};

const hostOf = (config_json: string): string => {
  try {
    const base = (JSON.parse(config_json) as { base_url?: unknown }).base_url;
    return typeof base === 'string' ? new URL(base).hostname.toLowerCase() : '';
  } catch {
    return '';
  }
};

/** The newest actions are enough: an older one is out of everybody's mind, and the table can be large. */
const STOPPED_ACTION_SQL = `SELECT 1 FROM (SELECT data FROM commits ORDER BY rowid DESC LIMIT 20000)
  WHERE json_extract(data, '$.status') = 'cancelled' LIMIT 1`;

export const readOwnerSetup = (from: OwnerSetupSources): OwnerSetup => {
  const { db } = from;
  const hasRow = (table: string, sql: string): boolean =>
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) !== undefined
    && db.prepare(sql).get() !== undefined;
  const dishes = once(() => from.dishStore.list());
  const eventStarts = once(() => createEventTriggersStore(db).list());
  const setUp = (...models: readonly (OwnedModel | undefined)[]): readonly OwnedModel[] =>
    models.filter((model): model is OwnedModel => model !== undefined && model.model.length > 0);
  const chatModels = once(() => {
    const config = from.llmConfig();
    return setUp(config?.slot_1, config?.slot_2, ...(config?.free_pool ?? []));
  });
  const recipes = once((): readonly OwnedRecipe[] => {
    const starts = eventStarts().filter(({ enabled }) => enabled);
    return from.recipeStore.listStored().map((stored) => {
      const definition = JSON.parse(stored.recipe_json) as { metadata?: { name?: string } };
      return {
        id: stored.recipe_id,
        name: definition.metadata?.name?.trim() || stored.recipe_id,
        own: stored.source === 'inline',
        json: stored.recipe_json,
        starts_on: starts.filter((start) => start.recipe_id === stored.recipe_id).map((start) => start.pattern),
        saved: dishes().filter((dish) => dish.recipe_id === stored.recipe_id).map((dish) => dish.config_overlay),
      };
    });
  });
  return {
    recipes,
    packs: once(() => new Set(from.contractStore === undefined ? [] : listInstalledPacks(from.contractStore)
      .flatMap((pack) => [pack.pack_slug, ...(pack.authored_pack_slug === undefined ? [] : [pack.authored_pack_slug])]))),
    connections: once(() => (from.connectionStore?.list({ kind: 'api' }) ?? []).map((row) => ({
      name: row.display_name.trim() || row.name,
      service: resolveConnectionVendor(row) ?? '',
      host: hostOf(row.config_json),
    }))),
    goals: once(() => from.goalStore.states().filter(({ state }) => state !== 'ended')
      .flatMap(({ goal_id }) => from.goalStore.get(goal_id) ?? [])),
    stoppedAutomations: once(() => {
      const nameOf = (recipe_id: string, dish_id: string | undefined): string =>
        dishes().find((dish) => dish.dish_id === dish_id)?.name.trim()
          || recipes().find((recipe) => recipe.id === recipe_id)?.name || recipe_id;
      return [
        ...createScheduleStore(db).list()
          .filter((schedule) => !schedule.enabled && schedule.last_status === 'error')
          .map((schedule) => nameOf(schedule.recipe_id, schedule.dish_id)),
        ...createCircuitBreakerStore(db).list()
          .filter((breaker) => breaker.auto_disabled).map((breaker) => nameOf(breaker.recipe_id, breaker.dish_id)),
        ...eventStarts().filter((start) => !start.enabled && start.last_error != null)
          .map((start) => nameOf(start.recipe_id, start.dish_id)),
      ];
    }),
    wordTemplates: once(() => (from.mailFactStore?.listTemplates() ?? [])
      .filter((template) => template.rules.some((rule) => rule.find.kind === 'keyword_map')).map((template) => template.name)),
    hasMailFacts: (type) => (from.mailFactStore?.factsState(type).facts ?? 0) > 0,
    hasCustomers: once(() => (from.sellerStore?.listCustomers() ?? []).length > 0),
    hasStoppedActions: once(() => hasRow('commits', STOPPED_ACTION_SQL)),
    chatModels,
    models: once(() => {
      const config = from.llmConfig();
      return [...chatModels(), ...setUp(config?.embeddings_slot, config?.transcription_slot)];
    }),
  };
};
