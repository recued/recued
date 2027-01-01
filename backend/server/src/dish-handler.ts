/** Dish rpc handlers — D-179 P1, dispatched from the WS registry.
 *
 *  D-319 — a dish is a recipe switched on: its settings, a name and an
 *  On/Off switch, and the triggers and schedules that start it on its own.
 *    dishes.list      list all (optional recipe_id filter)
 *    dishes.create    { recipe_id, name?, config_overlay?, enabled? } — switch on
 *    dishes.update    { dish_id, name?, config_overlay?, enabled?, main? }
 *    dishes.delete    by dish_id — its rows and continuity snapshot go too
 *    dishes.defaults  { recipe_id } — what a new dish starts from
 *    dishes.history   a dish's runs, each with the settings it ran with
 *
 *  A recipe's first dish is its MAIN dish (`is_default`); the server sets
 *  it, never the caller. What each change does to the dish's rows lives in
 *  `dish-automation.ts`.
 *
 *  Synchronous (`store` is in-process SQLite). Standing dishes only —
 *  ephemeral (manual-run) dish ids are minted inside the execute
 *  handler and never reach this surface. Dishes live ONLY on this
 *  instance — no cloud sync (D-097/D-102).
 */

import { feedYield } from './feed-yield.js';
import type { RunDecisionStore } from './storage/run-decision-store.js';
import {
  AI_AUTOMATION_AUTO_SET_BY_SWITCH,
  AUTOMATION_CONFLICT_CHANGES,
  EMAIL_AUTOMATION_RECIPE_ID, emailAutomationForInbox,
  type AiAutomationInbox,
  AI_AUTOMATION_PRICE_SOURCE_SET_BY_TRY,
  aiAutomationKeepingAuto,
  aiAutomationKeepingPriceSource,
  type AiAutomationAuto,
  DISH_ID_PREFIX,
  DISH_GROUP_ID_PREFIX,
  isWorkflowEntry,
  newDishAiAutomation,
  parseDishAiAutomation,
  RpcError,
  type AutomationConflictChange,
  type Dish,
  type DishConflictsResponse,
  type DishAiAutomation,
  type DishGroup,
  type DishLastRun,
  type DishListRow,
  type DishReview,
  type DishReviewRequest,
  type DishRunRow,
  type DishWebhookDoorChange,
  type AiAutomationPriceSource,
  type WorkflowEntry,
  type HandlerSlice,
  type RecipeDefinition,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { canonicalJsonString } from '@recued/recipes';
import { estimateSize, type StorageGate } from '@recued/storage-gate';
import type { AuditLogStore } from '@recued/storage';
import { checkReviewedTimers } from './ai-automation/playbook-evidence.js';
import { checkedStart, checkedVersion } from './ai-automation/playbook-versions.js';
import type { AutomationConflictsReader } from './automation-conflicts/conflicts.js';
import type { DishStore } from './dish-store.js';
import type { DishGroupStore } from './dish-group-store.js';
import type { DishContextStore } from './dish-context-store.js';
import type { DishAutomation } from './dish-automation.js';
import { checkDishReview, nextMain, reviewDish, type readDishStarts } from './dish-start-review.js';
import type { UnattendedSettingsGate } from './unattended-settings-gate.js';
import type { WsClient } from './ws-server.js';
import { readConnectionChoices } from './run-connection-choice.js';
import { changeDishGroupInEditor, readDishGroupEditor } from './dish-group-editor.js';

export interface DishHandlerDeps {
  store: DishStore;
  /** D-410 ruling 22, step 3b — who let each held action of a run through: `dishes.history` hands each run's to the
   *  dish's History. Absent ⇒ its rows carry none. */
  runDecisions?: Pick<RunDecisionStore, 'forChains'>;
  /** D-179 P3 — dish groups. Absent ⇒ `dish_groups.*` and dish
   *  `group_id` bindings fail closed (`not_configured`). */
  groupStore?: DishGroupStore;
  groupRecipeOf?: (recipe_id: string) => RecipeDefinition | null;
  /** Continuity snapshots — cleared on dish delete so a re-minted
   *  dish never inherits a dead instance's prior-run state. */
  contextStore?: DishContextStore;
  now?: () => number;
  /** Phase B gate — same posture as schedules: dishes are user-class,
   *  rejections surface as `storage_pressure`. Absent → no enforcement
   *  (legacy / test path). */
  gate?: StorageGate;
  /** Audit log — admission rejections emit `quota_exceeded` keyed to
   *  `dishes`. */
  auditLog?: AuditLogStore;
  /** D-319 — the rows that follow a dish (its triggers and schedules).
   *  Late-bound by the stage that composes triggers. Absent ⇒ dishes change
   *  and no row follows. */
  automation?: DishAutomation;
  recipeHashOf?: (recipe_id: string) => string | null;
  readStartCounts?: () => ReadonlyMap<string, { enabled: number; total: number }>;
  readStarts?: (request: DishReviewRequest) => ReturnType<typeof readDishStarts>;
  /** D-432 — where the owner's automations get in each other's way (`automation-conflicts/conflicts.ts`). Late-bound by the
   *  stage that composes triggers and schedules. Absent ⇒ `dishes.conflicts` is refused (`not_configured`). */
  conflicts?: AutomationConflictsReader;
  /** D-319 — what a new dish of a recipe starts from beyond its variable
   *  defaults (D-315's mail templates). Late-bound. */
  defaultsFor?: (recipe_id: string) => Record<string, unknown>;
  /** The publisher a recipe is installed under — the one its dishes carry.
   *  Absent, or null for a recipe that is gone ⇒ `'local'`. */
  publisherOf?: (recipe_id: string) => string | null;
  /** D-319 — is the recipe installed, and does it start on its own? What the
   *  one refused switch reads ({@link refuseSwitchOnNotInstalled}). Late-bound
   *  by the composition. Absent (a harness) ⇒ nothing is refused; null ⇒ the
   *  server has no such recipe. */
  recipeInstall?: (recipe_id: string) => RecipeInstallState | null;
  /** D-319 amendment (owner, 2026-10-11) — a dish that starts on its own is not
   *  made on, switched on, or saved while on with a setting its recipe needs left
   *  empty (`unattended-settings-gate.ts`). Absent ⇒ no refusal; the run still
   *  refuses (`execute-handler.ts`). */
  unattendedSettings?: Pick<UnattendedSettingsGate, 'assertDish'>;
  /** D-209 — a recipe's webhook door FOLLOWS ITS MAIN DISH
   *  (`followMainDishWebhookDoors`): a pushed run takes the main dish's
   *  settings and its choice of connection, so the door it runs under is
   *  re-derived whenever either changes, the dish is made main, or the main dish
   *  goes. Late-bound by the composition (the door substrate composes after the
   *  dish stores). Absent ⇒ no door moves (a harness, or a server without
   *  webhooks). */
  webhookDoors?: {
    mainDishChanged(recipe_id: string): readonly DishWebhookDoorChange[];
  };
  /** D-320 §3.4 — refuses a dish's choice of connection that names a slot the
   *  recipe does not sign in through, or a connection not on that slot's list
   *  (`checkDishConnections`). Late-bound by the websocket server. Absent ⇒ a
   *  dish naming connections is refused. */
  checkConnectionChoices?: (recipe_id: string, connections: Readonly<Record<string, string>>) => void;
  /** D-402 slice H3c — a recipe's browser settings (`recipeBrowserSettings`) and its own values, for
   *  "Use this browser instead". Late-bound by the websocket server. Absent ⇒ `dishes.use_browser` is
   *  refused (`not_configured`); null ⇒ no such recipe. */
  browserSettingsOf?: (recipe_id: string) => { readonly keys: readonly string[]; readonly variables: Readonly<Record<string, unknown>> } | null;
  /** D-402 slice H3c — the browsers paired now, by lasting id (routing's `listBrowsers`). Late-bound. */
  pairedBrowsers?: () => ReadonlyArray<{ readonly browser_id: string }>;
  /** D-410 slice 3 — does the recipe declare D-410 support (`recipeDeclaresAiAutomation`)? A new dish of one starts
   *  as an AI automation, switched over (ruling 15); a dish of any other recipe is refused one. Late-bound by the
   *  websocket server. Absent ⇒ no recipe does. */
  recipeAiAutomation?: (recipe_id: string) => boolean;
  /** Recheck the actual account at the write, after the owner has reviewed the setup. */
  emailInboxReady?: (inbox: AiAutomationInbox) => boolean;
  /** A Discord recipe may run by hand. Background intake needs a separate grant for its channel. */
  recipeDiscordMessages?: (recipe_id: string) => boolean;
  /** D-410 slice 3 — a dish deleted takes its AI automation's cases with it (D-403). Late-bound. */
  forgetAiAutomation?: (dish_id: string) => void;
  /** D-410 slice 10, part 4 — a save switched an AI automation back to today's rules while its Auto was on: Auto went off
   *  with it, so its learned rules end as Turn off Auto ends them (ruling 24). Late-bound. */
  aiAutomationAutoEnded?: (dish_id: string) => void;
}

/** D-410 slice 3 — a dish's AI automation from a caller: refused for a recipe that does not declare support, and
 *  read through the contracts' closed parse. D-410 part 5e — its price source kept as the dish holds it (`stored`): set
 *  only by trying it (`setDishPriceSource`), never by a save. */
const requireDishAiAutomation = (
  deps: DishHandlerDeps, recipe_id: string, value: unknown, stored: DishAiAutomation | undefined, creating = false,
): DishAiAutomation => {
  if (deps.recipeAiAutomation?.(recipe_id) !== true) {
    throw new RpcError('bad_request', 'This recipe does not support an AI automation.', 400);
  }
  const parsed = parseDishAiAutomation(value);
  if (!parsed.ok) throw new RpcError('bad_request', parsed.reason, 400);
  if (!creating && !!parsed.value.draft_only !== !!stored?.draft_only)
    throw new RpcError('bad_request', 'Create a separate automation to change the draft-only boundary.', 400);
  const { inbox } = parsed.value;
  if (!creating && inbox && (inbox.slug !== stored?.inbox?.slug || inbox.receive_incarnation !== stored.inbox.receive_incarnation)) {
    throw new RpcError('bad_request', 'Set up a new automation to use a different inbox.', 400);
  }
  // A save from an older client can leave this field out. It cannot widen the inbox.
  const kept = aiAutomationKeepingPriceSource(stored?.inbox ? { ...parsed.value, inbox: stored.inbox } : parsed.value, stored);
  if (kept === null) throw new RpcError('bad_request', AI_AUTOMATION_PRICE_SOURCE_SET_BY_TRY, 400);
  // D-410 slice 10, part 4 — and its Auto as the dish holds it: set only by Auto's switch, ended by Turn off Auto, and
  // gone when the save switches it back to today's rules.
  const withAuto = aiAutomationKeepingAuto(kept, stored);
  if (withAuto === null) throw new RpcError('bad_request', AI_AUTOMATION_AUTO_SET_BY_SWITCH, 400);
  if (!deps.recipeDiscordMessages?.(recipe_id)) {
    if (withAuto.discord_channel_id) throw new RpcError('bad_request', 'This recipe does not read Discord messages.', 400);
    return withAuto;
  }
  const { discord_since: _untrusted, discord_channel_id, ...rest } = withAuto;
  if (!withAuto.switched_over || !discord_channel_id) return { ...rest, switched_over: false };
  const since = stored?.switched_over && stored.discord_channel_id === discord_channel_id ? stored.discord_since : undefined;
  return { ...withAuto, discord_since: since ?? deps.now?.() ?? Date.now() };
};

/** D-320 §3.4 — a dish's `connections`: connection names by slot, checked against
 *  the recipe's lists. `null` or `{}` is no choice: the dish takes the default. */
const requireDishConnections = (
  deps: DishHandlerDeps,
  recipe_id: string,
  value: unknown,
): Record<string, string> | undefined => {
  if (value === null) return undefined;
  const choices = readConnectionChoices(value);
  if (choices === undefined) return undefined;
  if (deps.checkConnectionChoices === undefined) {
    throw new RpcError(
      'not_configured',
      "Choosing a dish's connection needs a server that keeps its packs' connections.",
      501,
    );
  }
  deps.checkConnectionChoices(recipe_id, choices);
  return choices;
};

/** The door changes a main-dish change made, for the rpc result: only the ones
 *  that MOVED something — an unchanged door is not news to the owner. */
const movedWebhookDoors = (
  deps: DishHandlerDeps,
  recipe_id: string,
): { webhook_doors?: DishWebhookDoorChange[] } => {
  const moved = (deps.webhookDoors?.mainDishChanged(recipe_id) ?? [])
    .filter((change) => change.state !== 'unchanged');
  return moved.length > 0 ? { webhook_doors: [...moved] } : {};
};

/** D-319 — a recipe's install state, as the switch reads it. */
export interface RecipeInstallState {
  readonly installed: boolean;
  /** It declares a timer or a trigger (`startsOnItsOwn`). */
  readonly startsOnItsOwn: boolean;
  /** Its name, for the refusal. */
  readonly name: string;
  /** The packs that ship it (`<publisher>.<slug>`) — filled only when the
   *  answer is a refusal, so a switch that goes ahead pays no roster walk. */
  readonly packs: ReadonlyArray<{ readonly ref: string; readonly name: string }>;
}

/** Page size for `dishes.history` when the caller names none. Bounded
 *  because the audit store filters in JS over a full scan (§ 4.3) — an
 *  unbounded page would ship the whole log for one row's detail view. */
const DISH_HISTORY_DEFAULT_LIMIT = 50;

const generateDishId = (): string => {
  // Same scheme as schedule ids: timestamp (base36) + 6 random chars.
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${DISH_ID_PREFIX}${ts}${rnd}`;
};

const generateGroupId = (): string => {
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${DISH_GROUP_ID_PREFIX}${ts}${rnd}`;
};

/** Validate a dish's group binding at write time: the group must
 *  exist (when a group store is wired). Returns the validated id. */
const requireGroupBinding = (
  deps: DishHandlerDeps,
  group_id: string,
): string => {
  if (!deps.groupStore) {
    throw new RpcError('not_configured', 'dish groups require a DB-backed server', 501);
  }
  if (deps.groupStore.get(group_id) === null) {
    throw new RpcError('not_found', `Dish group '${group_id}' not found`, 404);
  }
  return group_id;
};

const requireOverlay = (
  value: unknown,
  field: string,
): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RpcError('bad_request', `${field} must be an object`, 400);
  }
  return value as Record<string, unknown>;
};

/** D-319 — there are no managed dishes any more. A schedule, trigger or
 *  auto-run timer belongs to a dish and owns none (the per-row config dishes
 *  D-179 minted and D-215 guarded are retired), so every dish is the owner's
 *  to edit, switch and remove through this rpc. */

/** D-319 — refuse the one switch that would start nothing: switching on a
 *  recipe that starts on its own when the server only SHIPS it (bundled, not
 *  installed). Its own starts are read from the INSTALLED recipes alone — the
 *  auto-run roster (`listInstallInputs`) and the declarative trigger
 *  reconciler both walk `listStored()` — so the dish would show On while its
 *  timer and its triggers never ran. Switching on is what the owner asked;
 *  installing the pack is what makes it true, so the refusal says so.
 *
 *  ⚠ Only the switch: a schedule or trigger the owner adds names the recipe
 *  by id and runs the shipped copy, so a dish made to hold one
 *  (`mainDishFor`) and a dish that already holds one switch as before. Same
 *  code and `missing_packs` shape as the run and schedule refusals, so a
 *  surface can offer the same install link. */
const refuseSwitchOnNotInstalled = (deps: DishHandlerDeps, recipe_id: string): void => {
  const state = deps.recipeInstall?.(recipe_id);
  if (state === undefined || state === null || state.installed || !state.startsOnItsOwn) return;
  // One pack ⇒ name and link it; several ship it ⇒ any one would do, which
  // `missing_packs` ("install them") cannot say, so the message alone does.
  const only = state.packs.length === 1 ? state.packs[0] : undefined;
  throw new RpcError(
    'pack_not_installed',
    only !== undefined
      ? `'${state.name}' comes with the ${only.name} pack, which is not installed. `
        + 'Install it from Packs, then switch it on.'
      : `'${state.name}' comes with a pack that is not installed. Install it from Packs, then switch it on.`,
    400,
    undefined,
    only !== undefined ? { missing_packs: [only.ref] } : undefined,
  );
};

const checkAdmission = (
  deps: DishHandlerDeps,
  bytes: number,
  verb: string,
  now: number,
): void => {
  if (!deps.gate || bytes <= 0) return;
  const check = deps.gate.canWrite(bytes);
  if (check.ok) return;
  if (deps.auditLog) {
    void deps.auditLog.logActivity({
      activity_id: '',
      timestamp: now,
      action: 'quota_exceeded',
      target: 'dishes',
      detail: check.reason ?? 'storage_pressure',
    }).catch(() => { /* best-effort */ });
  }
  throw new RpcError(
    check.reason === 'writes_blocked' ? 'storage_pressure' : check.reason ?? 'storage_pressure',
    `dish ${verb} rejected: ${check.reason}`,
    507,
  );
};

export const listDishes = async (
  deps: DishHandlerDeps,
  query: { recipe_id?: string; review?: DishReviewRequest; pack_status?: boolean },
): Promise<{ dishes: DishListRow[]; first_setup_supported?: true; review?: DishReview; last_runs?: Record<string, DishLastRun> }> => {
  const rows = query.recipe_id
    ? deps.store.listByRecipe(query.recipe_id)
    : deps.store.list();
  const request = query.review;
  if (request !== undefined && (!request || typeof request.dish_id !== 'string'
      || !['pause', 'resume', 'remove'].includes(request.action))) {
    throw new RpcError('bad_request', 'Choose a dish and an action to review.', 400);
  }
  // Before the audit await, so the dish and its review describe the same instant.
  const subject = request && rows.find(d => d.dish_id === request.dish_id);
  const review = request && subject ? reviewDish(deps, subject, request.action) : undefined;
  const groupOverlays = new Map<string, Record<string, unknown>>();
  const counts = query.pack_status && rows.length ? deps.readStartCounts?.() : undefined;
  const dishes = rows.map(row => {
    const dish = counts ? { ...row, starts: counts.get(row.dish_id) ?? { enabled: 0, total: 0 } } : row;
    if (!dish.group_id || !deps.groupStore) return dish;
    let overlay = groupOverlays.get(dish.group_id);
    if (!overlay) {
      overlay = deps.groupStore.get(dish.group_id)?.config_overlay ?? {};
      groupOverlays.set(dish.group_id, overlay);
    }
    const inherited = Object.entries(overlay).filter(([key]) => !Object.hasOwn(dish.config_overlay, key));
    return inherited.length ? { ...dish, inherited_config: Object.fromEntries(inherited) } : dish;
  });
  // D-215 slice 3 — the last-outcome cell, resolved in ONE audit scan for
  // the whole page rather than per row. Absent audit store ⇒ the field is
  // omitted entirely; the surface treats "no map" and "not in the map"
  // identically (unknown → "never run"), so this degrades rather than
  // rendering every dish as failed.
  const result = { dishes, ...(review && { review }),
    ...(query.pack_status && deps.store.realmDatabase && deps.recipeHashOf && { first_setup_supported: true as const }) };
  if (!deps.auditLog || dishes.length === 0) return result;
  const latest = await deps.auditLog.latestByDishes(dishes.map((d) => d.dish_id));
  if (latest.size === 0) return result;
  const last_runs: Record<string, DishLastRun> = {};
  for (const [dish_id, entry] of latest) {
    last_runs[dish_id] = {
      run_id: entry.run_id,
      started_at: entry.started_at,
      commit_status: entry.commit_status,
    };
  }
  return { ...result, last_runs };
};

/** D-215 slice 5 — one dish's run history, newest first.
 *
 *  ⚠ Consults NO dish store, deliberately. `dish_id` is an audit-row field
 *  and OUTLIVES the dish: auto-run config versioning dissolves the prior
 *  dish on every change, and a one-shot retires itself on success (§ 5).
 *  Looking the dish up here to "validate" the id would break exactly the
 *  case this exists to serve — a RETIRED dish's history.
 *
 *  An unknown id is an empty list, never an error. "No runs yet" and "this
 *  dish is gone" are both legitimate answers, and the caller distinguishes
 *  them by whether `dishes.list` still carries the row; the server has no
 *  better information than that. */
export const dishHistory = async (
  deps: DishHandlerDeps,
  query: { dish_id?: unknown; limit?: unknown },
): Promise<{ runs: DishRunRow[] }> => {
  const dish_id = typeof query.dish_id === 'string' ? query.dish_id : '';
  if (dish_id.length === 0) {
    throw new RpcError('bad_request', 'dish_id is required', 400);
  }
  if (!deps.auditLog) return { runs: [] };
  const limit = typeof query.limit === 'number' && Number.isFinite(query.limit)
    ? Math.max(0, Math.trunc(query.limit))
    : DISH_HISTORY_DEFAULT_LIMIT;
  const entries = await deps.auditLog.listByDish(dish_id, limit);
  // D-410 ruling 22, step 3b — who decided, for the page in one read. A read that fails leaves the history as it was.
  let decisions: ReadonlyMap<string, DishRunRow['decisions']> = new Map();
  try {
    decisions = deps.runDecisions?.forChains(entries.map((entry) => entry.run_id)) ?? decisions;
  } catch {
    // History without its decisions is still the history.
  }
  return {
    runs: entries.map((entry) => {
      const tally = feedYield(entry.run_yield);
      return {
        ...(tally && { run_yield: tally }),
        run_id: entry.run_id,
        started_at: entry.started_at,
        duration_ms: entry.duration_ms,
        commit_status: entry.commit_status,
        trigger_source: entry.trigger_source,
        error: ((entry.errors ?? [])[0] as { message?: string } | undefined)?.message ?? null,
        // D-319 — a dish's settings are edited in place: what THIS run used.
        config: entry.config_snapshot !== undefined && entry.config_snapshot !== null
          ? { ...entry.config_snapshot }
          : null,
        ...(decisions.get(entry.run_id) !== undefined ? { decisions: decisions.get(entry.run_id)! } : {}),
      };
    }),
  };
};

/** Store a new dish. The recipe's first is its MAIN dish; a concurrent
 *  create that loses the race for main is stored as an ordinary one. */
const storeNewDish = (deps: DishHandlerDeps, dish: Dish, now: number): Dish => {
  checkAdmission(deps, estimateSize(dish), 'creation', now);
  try {
    deps.store.set(dish);
    return dish;
  } catch (e) {
    if (!dish.is_default || !(e instanceof Error) || !e.message.includes('UNIQUE')) throw e;
    const ordinary: Dish = { ...dish, is_default: false };
    deps.store.set(ordinary);
    return ordinary;
  }
};

// This is a precondition on the pack action. Ordinary dish creation must
// still allow two intentional configurations of the same recipe.
const checkFirstSetup = (deps: DishHandlerDeps, id: string, hash: unknown): void => {
  if (!deps.store.realmDatabase || !deps.recipeHashOf) {
    throw new RpcError('unavailable', 'Review this recipe in Automation.', 503);
  }
  if (typeof hash !== 'string' || !hash || deps.recipeHashOf(id) !== hash) {
    throw new RpcError('conflict', 'The recipe changed. Reopen this pack to review it.', 409);
  }
  if (deps.store.listByRecipe(id).length) {
    throw new RpcError('conflict', 'This recipe already has a setup. Review it in Automation.', 409);
  }
};

/** D-319 — switch a recipe on: a dish with these settings. `switchOn`
 *  (default: the dish's own `enabled`) turns on every row it starts with —
 *  the recipe's declared triggers; a dish made only to hold a schedule's or
 *  a trigger's settings passes `false`, and only that row runs. */
export const createDish = (
  deps: DishHandlerDeps,
  body: {
    recipe_id?: unknown;
    publisher_id?: unknown;
    name?: unknown;
    config_overlay?: unknown;
    enabled?: unknown;
    group_id?: unknown;
    connections?: unknown;
    ai_automation?: unknown;
    playbook_copy?: unknown;
    first_for_hash?: unknown;
  },
  opts: { readonly switchOn?: boolean } = {},
): { dish: Dish; webhook_doors?: DishWebhookDoorChange[] } => {
  const recipe_id = typeof body.recipe_id === 'string' ? body.recipe_id : null;
  if (!recipe_id) {
    throw new RpcError('bad_request', 'recipe_id is required', 400);
  }
  const publisher_id = typeof body.publisher_id === 'string'
    ? body.publisher_id
    : deps.publisherOf?.(recipe_id) ?? 'local';
  if (body.name !== undefined && typeof body.name !== 'string') {
    throw new RpcError('bad_request', 'name must be a string', 400);
  }
  const name = body.name ?? '';
  const config_overlay = body.config_overlay === undefined
    ? {}
    : requireOverlay(body.config_overlay, 'config_overlay');
  // `enabled` gates dish lifecycle — malformed input is rejected, never
  // silently defaulted (codex LOW fold).
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    throw new RpcError('bad_request', 'enabled must be a boolean', 400);
  }
  const enabled = body.enabled ?? true;
  if (body.group_id !== undefined && typeof body.group_id !== 'string') {
    throw new RpcError('bad_request', 'group_id must be a string', 400);
  }
  const group_id = body.group_id !== undefined
    ? requireGroupBinding(deps, body.group_id)
    : undefined;
  const connections = body.connections !== undefined
    ? requireDishConnections(deps, recipe_id, body.connections)
    : undefined;
  // D-410 slice 3 — a new dish of a recipe that declares support starts as an AI automation, switched over, with no
  // model chosen (ruling 15): nothing is handed until the owner chooses where its AI runs (ruling 14).
  const ai_automation = body.ai_automation !== undefined
    ? requireDishAiAutomation(deps, recipe_id, body.ai_automation, undefined, true)
    : deps.recipeDiscordMessages?.(recipe_id) ? { ...newDishAiAutomation(), switched_over: false }
    : deps.recipeAiAutomation?.(recipe_id) === true ? newDishAiAutomation() : undefined;
  if (ai_automation?.inbox) {
    const inbox = ai_automation.inbox;
    if (recipe_id !== EMAIL_AUTOMATION_RECIPE_ID || !ai_automation.switched_over || !ai_automation.model_source_id
      || !deps.emailInboxReady?.(inbox)) {
      throw new RpcError('bad_request', 'Check the Reply Desk installation, inbox and AI model, then review your setup again.', 400);
    }
    // Keep two concurrent starts (or a retry after a lost reply) from creating competing rules.
    if (emailAutomationForInbox(deps.store.listByRecipe(recipe_id), inbox)) {
      throw new RpcError('bad_request', 'An existing automation covers this inbox. Open it to review its settings.', 400);
    }
  }
  if (ai_automation?.discord_channel_id && ai_automation.discord_channel_id !== config_overlay.channel_id) {
    throw new RpcError('bad_request', 'Confirm the same Discord channel as the one in the dish settings.', 400);
  }
  // What `created` turns on: the switch, and only for a dish made on.
  const dish_id = generateDishId();
  if ((opts.switchOn ?? enabled) && enabled) {
    refuseSwitchOnNotInstalled(deps, recipe_id);
    deps.unattendedSettings?.assertDish({
      dish_id, recipe_id, name, config_overlay, enabled,
      ...(group_id !== undefined ? { group_id } : {}),
      ...(connections !== undefined ? { connections } : {}),
    });
  }

  const now = deps.now?.() ?? Date.now();
  const save = () => checkedStart(deps.store.realmDatabase, body.playbook_copy, () => storeNewDish(deps, {
    dish_id,
    recipe_id,
    publisher_id,
    name,
    is_default: deps.store.getDefault(recipe_id) === null,
    config_overlay,
    enabled,
    ...(group_id !== undefined ? { group_id } : {}),
    ...(connections !== undefined ? { connections } : {}),
    ...(ai_automation !== undefined ? { ai_automation } : {}),
    created_at: now,
  }, now));
  const db = deps.store.realmDatabase;
  const first = () => {
    checkFirstSetup(deps, recipe_id, body.first_for_hash);
    if (canonicalJsonString(deps.defaultsFor?.(recipe_id) ?? {}) !== canonicalJsonString(config_overlay)) {
      throw new RpcError('conflict', 'Installation settings changed. Review them again.', 409);
    }
    return save();
  };
  // Take the writer lock before testing absence. A read followed by an
  // ordinary create can otherwise race and become a secondary dish.
  const dish = body.first_for_hash === undefined ? save() : db ? db.transaction(first).immediate() : first();
  deps.automation?.created(dish, { switchOn: opts.switchOn ?? enabled });
  // The recipe's first dish is its main one: its settings are what a pushed run
  // now takes, so a webhook door that could not exist before may exist now.
  return { dish, ...(dish.is_default ? movedWebhookDoors(deps, recipe_id) : {}) };
};

/** D-319 — the dish a schedule or trigger made for a recipe WITHOUT naming
 *  one belongs to: the recipe's main dish. With none, one is made, on, from
 *  the settings given — the caller asked for them (the run dialog's
 *  "Config for every scheduled run"). It is not switched on as a whole: only
 *  the row being made runs, and the recipe's own triggers wait for the
 *  switch (§ 3.3).
 *
 *  Settings given for a recipe that HAS a main dish are refused unless they
 *  are its settings already: settings belong to the dish, and quietly
 *  dropping them would run the row with values the owner did not choose.
 *
 *  D-209 — making the main dish can open, change or close the recipe's webhook
 *  door, as `dishes.create` can; `webhook_doors` says what moved, for the rpc
 *  that made the row to return. An existing main dish moves nothing. */
export const mainDishFor = (
  deps: DishHandlerDeps,
  input: { recipe_id: string; publisher_id: string; config_overlay: Record<string, unknown> | null },
): { dish: Dish; webhook_doors?: DishWebhookDoorChange[] } => {
  const main = deps.store.getDefault(input.recipe_id);
  if (main !== null) {
    const given = input.config_overlay ?? {};
    if (Object.keys(given).length > 0 && !sameSettings(given, main.config_overlay)) {
      throw new RpcError(
        'conflict',
        `Settings belong to the dish: '${input.recipe_id}' runs with the settings of its dish `
          + `'${main.dish_id}' — change them there, or add another dish with these.`,
        409,
      );
    }
    return { dish: main };
  }
  return createDish(deps, {
    recipe_id: input.recipe_id,
    publisher_id: input.publisher_id,
    config_overlay: input.config_overlay ?? {},
    enabled: true,
  }, { switchOn: false });
};

/** Key-order-independent equality of two settings overlays. */
const sameSettings = (a: unknown, b: unknown): boolean => {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
    }
    return value;
  };
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
};

/** D-319 — settings change in place, from the dish's next run (each run
 *  records what it used); `enabled` switches every row of the dish, and is
 *  acted on even when unchanged — "switch on" is also how the owner re-arms
 *  a dish some of whose rows the server stopped; `main: true` makes it the
 *  recipe's main dish. */
/** D-402 slice H3c (ruling 14) — "Use this browser instead": each browser setting of the dish that holds
 *  `from`, by the value its run reads (its own, else its group's, else the recipe's), now holds `to`, one
 *  of the browsers paired now. A fresh pairing is a new browser, so this is how a recipe follows it.
 *
 *  ⛔ Only those settings change: the rest of its settings are the ones stored now, read and written in one
 *  turn (`updateDish` is synchronous), never a copy a client held, which would undo a change made meanwhile.
 *  Saved through `updateDish`, so a dish that starts on its own is checked as any save is. */
export const useBrowserInstead = (
  deps: DishHandlerDeps,
  body: { dish_id?: unknown; from?: unknown; to?: unknown },
): { dish: Dish; moved: string[] } => {
  const required = (value: unknown, name: string): string => {
    if (typeof value !== 'string' || value.trim() === '') throw new RpcError('bad_request', `${name} is required`, 400);
    return value.trim();
  };
  const dish_id = required(body.dish_id, 'dish_id');
  const from = required(body.from, 'from');
  const to = required(body.to, 'to');
  if (deps.browserSettingsOf === undefined || deps.pairedBrowsers === undefined) {
    throw new RpcError('not_configured', 'Choosing a browser needs a server that pairs browsers.', 501);
  }
  const dish = deps.store.get(dish_id);
  if (!dish) throw new RpcError('not_found', `Dish '${dish_id}' not found`, 404);
  if (!deps.pairedBrowsers().some((browser) => browser.browser_id === to)) {
    throw new RpcError('bad_request', 'Choose one of the browsers paired now.', 400);
  }
  const recipe = deps.browserSettingsOf(dish.recipe_id);
  if (recipe === null) throw new RpcError('not_found', `Recipe '${dish.recipe_id}' not found`, 404);
  const group: Readonly<Record<string, unknown>> = dish.group_id !== undefined && dish.group_id !== null
    ? deps.groupStore?.get(dish.group_id)?.config_overlay ?? {}
    : {};
  const own = (layer: Readonly<Record<string, unknown>>, key: string) => Object.prototype.hasOwnProperty.call(layer, key);
  const held = (key: string): unknown =>
    own(dish.config_overlay, key) ? dish.config_overlay[key] : own(group, key) ? group[key] : recipe.variables[key];
  const moved = [...recipe.keys].sort().filter((key) => held(key) === from);
  if (moved.length === 0) throw new RpcError('bad_request', 'No browser setting of this dish holds that browser.', 400);
  const config_overlay: Record<string, unknown> = { ...dish.config_overlay };
  for (const key of moved) config_overlay[key] = to;
  return { dish: updateDish(deps, dish_id, { config_overlay }).dish, moved };
};

/** D-410 ruling 23, step 23b — a workflow entry as a caller sends it: `record` or `occurrence`, or `null` for none. */
const requireWorkflowEntry = (value: unknown): WorkflowEntry | undefined => {
  if (value === null) return undefined;
  if (isWorkflowEntry(value)) return value;
  throw new RpcError('bad_request', 'workflow_entry must be "record", "occurrence" or null', 400);
};

export const updateDish = (
  deps: DishHandlerDeps,
  dish_id: string,
  body: {
    name?: unknown;
    config_overlay?: unknown;
    enabled?: unknown;
    group_id?: unknown;
    main?: unknown;
    connections?: unknown;
    ai_automation?: unknown;
    expected_ai_automation?: unknown;
    expected_playbook?: unknown;
    expected_starts_revision?: unknown;
    workflow_entry?: unknown;
  },
): { dish: Dish; webhook_doors?: DishWebhookDoorChange[] } => {
  const existing = deps.store.get(dish_id);
  if (!existing) {
    throw new RpcError('not_found', `Dish '${dish_id}' not found`, 404);
  }
  if (body.name !== undefined && typeof body.name !== 'string') {
    throw new RpcError('bad_request', 'name must be a string', 400);
  }
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    throw new RpcError('bad_request', 'enabled must be a boolean', 400);
  }
  if (body.main !== undefined && body.main !== true) {
    throw new RpcError('bad_request', 'main must be true — make another dish main instead', 400);
  }
  // `group_id: null` detaches; a string re-binds (validated); absent
  // leaves membership untouched.
  if (
    body.group_id !== undefined &&
    body.group_id !== null &&
    typeof body.group_id !== 'string'
  ) {
    throw new RpcError('bad_request', 'group_id must be a string or null', 400);
  }
  // Off → On is a switch on. A dish that holds a schedule or trigger of its
  // own still switches: those rows run the shipped recipe by id. One with
  // none would only re-arm the recipe's own starts, which it never runs.
  if (body.enabled === true && !existing.enabled
    && (deps.automation?.ownRows?.(dish_id) ?? 0) === 0) {
    refuseSwitchOnNotInstalled(deps, existing.recipe_id);
  }
  const updated: Dish = {
    ...existing,
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.config_overlay !== undefined
      ? { config_overlay: requireOverlay(body.config_overlay, 'config_overlay') }
      : {}),
    ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
  };
  if (body.group_id === null) {
    delete updated.group_id;
  } else if (typeof body.group_id === 'string') {
    updated.group_id = requireGroupBinding(deps, body.group_id);
  }
  // D-320 §3.4 — replaces the dish's choice of connection; none clears it.
  if (body.connections !== undefined) {
    const connections = requireDishConnections(deps, existing.recipe_id, body.connections);
    if (connections === undefined) delete updated.connections;
    else updated.connections = connections;
  }
  if (body.expected_ai_automation !== undefined && !sameSettings(existing.ai_automation, body.expected_ai_automation)) {
    throw new RpcError('conflict', 'The AI settings changed. Refresh the flow and review your edit again.', 409);
  }
  // D-410 slice 3 — replaces the dish's AI automation: switched over or back (its settings kept), its grid, model,
  // voice, knowledge set and lists.
  if (body.ai_automation !== undefined) {
    if (existing.ai_automation?.booking?.allowed_days && body.expected_ai_automation === undefined && body.expected_playbook === undefined)
      throw new RpcError('conflict', 'Review the current booking days in View flow before changing this automation.', 409);
    updated.ai_automation = requireDishAiAutomation(deps, existing.recipe_id, body.ai_automation, existing.ai_automation);
  }
  // Editing the manual run's channel never moves an existing grant to another channel.
  if (updated.ai_automation?.discord_channel_id && updated.config_overlay.channel_id !== updated.ai_automation.discord_channel_id) {
    const { discord_channel_id: _id, discord_since: _since, ...rest } = updated.ai_automation;
    updated.ai_automation = { ...rest, switched_over: false };
  }
  // D-410 ruling 23, step 23b — where the workflow of the dish on its own starts; `null` follows its trigger again.
  if (body.workflow_entry !== undefined) {
    const entry = requireWorkflowEntry(body.workflow_entry);
    if (entry === undefined) delete updated.workflow_entry;
    else updated.workflow_entry = entry;
  }

  // Switched on, or its settings saved while on.
  if (updated.enabled && (body.enabled === true || body.config_overlay !== undefined || body.group_id !== undefined)) {
    deps.unattendedSettings?.assertDish(updated);
  }

  const now = deps.now?.() ?? Date.now();
  const projected = Math.max(0, estimateSize(updated) - estimateSize(existing));
  checkAdmission(deps, projected, 'update', now);
  if (body.expected_starts_revision !== undefined) {
    if (body.enabled === undefined || Object.keys(body).some(key => !['dish_id', 'enabled', 'expected_starts_revision'].includes(key))) {
      throw new RpcError('bad_request', 'Review the switch separately from other edits.', 400);
    }
    checkDishReview(deps, existing, body.enabled ? 'resume' : 'pause', body.expected_starts_revision);
  }
  const db = deps.store.realmDatabase;
  checkedVersion(db,dish_id,body.expected_playbook,()=>{
    if (db && body.expected_playbook !== undefined) checkReviewedTimers(db,dish_id,existing.ai_automation,updated.ai_automation);
    deps.store.set(updated);
  });
  const stored = body.main === true ? deps.store.setMain(dish_id) ?? updated : updated;
  // D-410 slice 10, part 4 — switched back to today's rules with Auto on: Auto went off with it.
  if (existing.ai_automation?.auto !== undefined && updated.ai_automation?.auto === undefined) {
    deps.aiAutomationAutoEnded?.(dish_id);
  }

  // A switch re-makes the recipe's rows before writing them, so settings
  // changed in the same call are followed by it too.
  if (body.enabled !== undefined) deps.automation?.switched(stored, body.expected_starts_revision !== undefined);
  else if (body.config_overlay !== undefined || body.group_id !== undefined) deps.automation?.settingsChanged(stored);
  else deps.automation?.touched();
  // The main dish's settings and its choice of connection are what a pushed run
  // takes (D-320 §3.4): they changed if this dish is main and either did, or if it
  // just BECAME main.
  const mainSettingsMoved = stored.is_default
    && (body.config_overlay !== undefined || body.connections !== undefined || !existing.is_default);
  return {
    dish: stored,
    ...(mainSettingsMoved ? movedWebhookDoors(deps, stored.recipe_id) : {}),
  };
};

/** D-410 part 5e, step 1 — keep an AI automation's price source, proven and tried by the caller, or take it away
 *  (null) (§3.9): the one write that sets it. Null: no such dish, or none with an AI automation. */
export const setDishPriceSource = (
  deps: DishHandlerDeps, dish_id: string, source: AiAutomationPriceSource | null,
): Dish | null => {
  const existing = deps.store.get(dish_id);
  if (!existing || existing.ai_automation === undefined) return null;
  const { price_source: _was, ...sales } = existing.ai_automation.sales ?? {};
  const nextSales = source === null ? sales : { ...sales, price_source: source };
  const { sales: _sales, ...rest } = existing.ai_automation;
  const updated: Dish = {
    ...existing,
    ai_automation: Object.keys(nextSales).length > 0 ? { ...rest, sales: nextSales } : rest,
  };
  const now = deps.now?.() ?? Date.now();
  checkAdmission(deps, Math.max(0, estimateSize(updated) - estimateSize(existing)), 'update', now);
  deps.store.set(updated);
  deps.automation?.touched();
  return updated;
};

/** D-410 slice 10, part 4 — keep an AI automation's Auto, or take it away (null): only Auto's switch, after its review,
 *  and Turn off Auto write it; a save keeps it as it is. Null: no such dish with an AI automation. */
export const setDishAuto = (deps: DishHandlerDeps, dish_id: string, auto: AiAutomationAuto | null): Dish | null => {
  const existing = deps.store.get(dish_id);
  if (!existing || existing.ai_automation === undefined) return null;
  if (existing.ai_automation.draft_only && auto) throw new RpcError('bad_request', 'This support automation only saves drafts.', 400);
  const { auto: _was, ...rest } = existing.ai_automation;
  const updated: Dish = { ...existing, ai_automation: auto === null ? rest : { ...rest, auto: { on_at: auto.on_at } } };
  const now = deps.now?.() ?? Date.now();
  checkAdmission(deps, Math.max(0, estimateSize(updated) - estimateSize(existing)), 'update', now);
  deps.store.set(updated);
  deps.automation?.touched();
  return updated;
};

/** D-319 — remove a dish: its triggers and schedules go with it, and its
 *  run-to-run memory. Removing the main dish makes the oldest remaining one
 *  main, so the runs that name no dish keep settings to run with. */
export const deleteDish = (
  deps: DishHandlerDeps,
  dish_id: string,
  expectedStartsRevision?: unknown,
): { deleted: true; webhook_doors?: DishWebhookDoorChange[] } => {
  // Read BEFORE deleting: the rows are found by the dish's id.
  const existing = deps.store.get(dish_id);
  if (!existing) {
    throw new RpcError('not_found', `Dish '${dish_id}' not found`, 404);
  }
  checkDishReview(deps, existing, 'remove', expectedStartsRevision);
  if (!deps.store.delete(dish_id)) {
    throw new RpcError('not_found', `Dish '${dish_id}' not found`, 404);
  }
  deps.contextStore?.clear(dish_id);
  deps.forgetAiAutomation?.(dish_id);
  if (existing.is_default) {
    const next = nextMain(existing, deps.store.listByRecipe(existing.recipe_id));
    if (next !== undefined) deps.store.setMain(next.dish_id);
  }
  deps.automation?.deleted(existing);
  // Removing the main dish hands its role to the next one, or to none — either
  // way a pushed run now takes different settings.
  return {
    deleted: true,
    ...(existing.is_default ? movedWebhookDoors(deps, existing.recipe_id) : {}),
  };
};

// ────────────────────────────────────────────────────────────────
// Dish groups — D-179 P3
// ────────────────────────────────────────────────────────────────

const requireGroupStore = (deps: DishHandlerDeps): DishGroupStore => {
  if (!deps.groupStore) {
    throw new RpcError('not_configured', 'dish groups require a DB-backed server', 501);
  }
  return deps.groupStore;
};

export const listDishGroups = (
  deps: DishHandlerDeps,
): { groups: { group: DishGroup; member_dish_ids: string[] }[]; editor_available?: true } => {
  const groupStore = requireGroupStore(deps);
  return {
    ...(deps.groupRecipeOf ? { editor_available: true } : {}),
    groups: groupStore.list().map((group) => ({
      group,
      member_dish_ids: deps.store.listByGroup(group.group_id).map((d) => d.dish_id),
    })),
  };
};

export const createDishGroup = (
  deps: DishHandlerDeps,
  body: { name?: unknown; config_overlay?: unknown; request_id?: unknown },
): { group: DishGroup } => {
  const groupStore = requireGroupStore(deps);
  if (typeof body.name !== 'string' || body.name.length === 0) {
    throw new RpcError('bad_request', 'name is required', 400);
  }
  const config_overlay = body.config_overlay === undefined
    ? {}
    : requireOverlay(body.config_overlay, 'config_overlay');
  let id = generateGroupId();
  if (body.request_id !== undefined) {
    if (typeof body.request_id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.request_id)) {
      throw new RpcError('bad_request', 'Invalid dish group request ID.', 400);
    }
    id = `${DISH_GROUP_ID_PREFIX}request_${body.request_id}`;
    const existing = groupStore.get(id);
    if (existing) {
      if (existing.name === body.name
        && canonicalJsonString(existing.config_overlay) === canonicalJsonString(config_overlay)) return { group: existing };
      throw new RpcError('conflict', 'This group creation request was already used. Refresh the group list.', 409);
    }
  }
  const now = deps.now?.() ?? Date.now();
  const group: DishGroup = {
    group_id: id,
    name: body.name,
    config_overlay,
    created_at: now,
  };
  checkAdmission(deps, estimateSize(group), 'group creation', now);
  groupStore.set(group);
  return { group };
};

export const updateDishGroup = (
  deps: DishHandlerDeps,
  group_id: string,
  body: { name?: unknown; config_overlay?: unknown; workflow_entry?: unknown },
): { group: DishGroup } => {
  const groupStore = requireGroupStore(deps);
  const existing = groupStore.get(group_id);
  if (!existing) {
    throw new RpcError('not_found', `Dish group '${group_id}' not found`, 404);
  }
  if (body.name !== undefined && (typeof body.name !== 'string' || body.name.length === 0)) {
    throw new RpcError('bad_request', 'name must be a non-empty string', 400);
  }
  const updated: DishGroup = {
    ...existing,
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.config_overlay !== undefined
      ? { config_overlay: requireOverlay(body.config_overlay, 'config_overlay') }
      : {}),
  };
  // D-410 ruling 23, step 23b — where the group's workflow starts; `null` follows its recipes' triggers again.
  if (body.workflow_entry !== undefined) {
    const entry = requireWorkflowEntry(body.workflow_entry);
    if (entry === undefined) delete updated.workflow_entry;
    else updated.workflow_entry = entry;
  }
  const now = deps.now?.() ?? Date.now();
  const projected = Math.max(0, estimateSize(updated) - estimateSize(existing));
  checkAdmission(deps, projected, 'group update', now);
  groupStore.set(updated);
  // Its dishes' runs read the group's settings, so their triggers follow them
  // (a folder or mailbox a trigger watches may be set here).
  if (body.config_overlay !== undefined) {
    for (const member of deps.store.listByGroup(group_id)) deps.automation?.settingsChanged(member);
  }
  return { group: updated };
};

export const deleteDishGroup = (
  deps: DishHandlerDeps,
  group_id: string,
): { deleted: true; detached_dish_ids: string[] } => {
  const groupStore = requireGroupStore(deps);
  // Existence first (codex fold): a vanished group is `not_found`,
  // never a silent success off dangling members. Then detach members
  // BEFORE dropping the row — detachGroup is itself transactional, so
  // a crash between the two leaves only an empty group behind
  // (re-deletable), never dishes pointing at a vanished group.
  if (groupStore.get(group_id) === null) {
    throw new RpcError('not_found', `Dish group '${group_id}' not found`, 404);
  }
  const detached_dish_ids = deps.store.detachGroup(group_id);
  groupStore.delete(group_id);
  // The detached dishes no longer read the group's settings; their triggers follow.
  for (const dish_id of detached_dish_ids) {
    const dish = deps.store.get(dish_id);
    if (dish !== null) deps.automation?.settingsChanged(dish);
  }
  return { deleted: true, detached_dish_ids };
};

/** D-319 — what a new dish of this recipe starts from beyond its variable
 *  defaults. */
export const dishDefaults = (
  deps: DishHandlerDeps,
  query: { recipe_id?: unknown; first_for_hash?: unknown },
): { config_overlay: Record<string, unknown>; first_setup_supported?: true } => {
  if (typeof query.recipe_id !== 'string' || query.recipe_id.length === 0) {
    throw new RpcError('bad_request', 'recipe_id is required', 400);
  }
  const recipe_id = query.recipe_id;
  const config_overlay = deps.defaultsFor?.(recipe_id) ?? {};
  if (query.first_for_hash === undefined) return { config_overlay };
  checkFirstSetup(deps, recipe_id, query.first_for_hash);
  refuseSwitchOnNotInstalled(deps, recipe_id);
  deps.unattendedSettings?.assertDish({ dish_id: '', recipe_id, enabled: true, name: recipe_id, config_overlay });
  return { config_overlay, first_setup_supported: true };
};

// ────────────────────────────────────────────────────────────────
// D-432 — what gets in an automation's way
// ────────────────────────────────────────────────────────────────

const CONFLICT_CHANGES: ReadonlySet<string> = new Set(AUTOMATION_CONFLICT_CHANGES);

const dishConflicts = async (deps: DishHandlerDeps, args: unknown): Promise<DishConflictsResponse> => {
  if (deps.conflicts === undefined) throw new RpcError('not_configured', 'This server cannot compare automations.', 501);
  const { dish_id, change } = (args ?? {}) as { dish_id?: unknown; change?: { method?: unknown; request?: unknown } | null };
  if (typeof dish_id === 'string' && dish_id !== '' && change === undefined) {
    const found = deps.conflicts.of(dish_id);
    if (found === null) throw new RpcError('not_found', `Dish '${dish_id}' not found`, 404);
    return { automations: found.conflicts.length === 0 ? [] : [found] };
  }
  if (dish_id === undefined && typeof change?.method === 'string' && CONFLICT_CHANGES.has(change.method)) {
    return { automations: await deps.conflicts.ofChange(change.method as AutomationConflictChange, change.request) };
  }
  throw new RpcError('bad_request', 'Name one dish, or a change that switches an automation on.', 400);
};

// ────────────────────────────────────────────────────────────────
// Handler slice — composeHandlers factory
// ────────────────────────────────────────────────────────────────

export type DishMethods =
  | 'dishes.list'
  | 'dishes.conflicts'
  | 'dishes.create'
  | 'dishes.update'
  | 'dishes.use_browser'
  | 'dishes.delete'
  | 'dishes.history'
  | 'dishes.defaults'
  | 'dish_groups.list'
  | 'dish_groups.create'
  | 'dish_groups.update'
  | 'dish_groups.editor.get'
  | 'dish_groups.editor.change'
  | 'dish_groups.delete';

export const makeDishHandlers = (
  deps: DishHandlerDeps | undefined,
): HandlerSlice<ServerRpcRegistry, DishMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  const requireGroupEditor = (client: WsClient) => {
    if (!client.instance_id || client.client_kind !== 'webclient') {
      throw new RpcError('unauthorized', 'Editing dish groups requires a paired webclient.', 401);
    }
  };
  return {
    methods: [
      'dishes.list', 'dishes.create', 'dishes.update', 'dishes.use_browser', 'dishes.delete',
      'dishes.conflicts', 'dishes.history', 'dishes.defaults',
      'dish_groups.list', 'dish_groups.create', 'dish_groups.update', 'dish_groups.editor.get',
      'dish_groups.editor.change', 'dish_groups.delete',
    ],
    handlers: {
      'dishes.list': async (args) => ({
        ...await listDishes(deps, args),
        ...(deps.recipeAiAutomation && { automation_limits: { booking_days: true as const, draft_only: true as const, email_steps: true as const, one_word_answers: true as const } }),
      }),
      'dishes.create': async (args) => createDish(deps, args),
      'dishes.update': async (args) => {
        if (!args.dish_id || typeof args.dish_id !== 'string') {
          throw new RpcError('bad_request', 'dish_id is required', 400);
        }
        return updateDish(deps, args.dish_id, args);
      },
      'dishes.use_browser': async (args) => useBrowserInstead(deps, args),
      'dishes.delete': async (args) => {
        if (!args.dish_id || typeof args.dish_id !== 'string') {
          throw new RpcError('bad_request', 'dish_id is required', 400);
        }
        return deleteDish(deps, args.dish_id, args.expected_starts_revision);
      },
      'dishes.conflicts': async (args) => dishConflicts(deps, args),
      'dishes.history': async (args) =>
        dishHistory(deps, args as { dish_id?: unknown; limit?: unknown }),
      'dishes.defaults': async (args) => dishDefaults(deps, args),
      'dish_groups.list': async () => listDishGroups(deps),
      'dish_groups.create': async (args) => createDishGroup(deps, args),
      'dish_groups.update': async (args) => {
        if (!args.group_id || typeof args.group_id !== 'string') {
          throw new RpcError('bad_request', 'group_id is required', 400);
        }
        return updateDishGroup(deps, args.group_id, args);
      },
      'dish_groups.editor.get': async (args, client) => {
        requireGroupEditor(client);
        return readDishGroupEditor(deps, args?.group_id);
      },
      'dish_groups.editor.change': async (args, client) => {
        requireGroupEditor(client);
        return changeDishGroupInEditor(deps, args, {
          group: (id, config_overlay) => updateDishGroup(deps, id, { config_overlay }),
          dish: (id, patch) => updateDish(deps, id, patch),
          workflow: (id, workflow_entry) => { updateDishGroup(deps, id, { workflow_entry }); },
        });
      },
      'dish_groups.delete': async (args) => {
        if (!args.group_id || typeof args.group_id !== 'string') {
          throw new RpcError('bad_request', 'group_id is required', 400);
        }
        return deleteDishGroup(deps, args.group_id);
      },
    },
  };
};
