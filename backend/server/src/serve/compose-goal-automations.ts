/** D-419 slice 4 (D-419 §5.12) — the owner's automations as `recued serve` reads them for a goal, and what a
 *  yes to a goal's suggestion changes of them: each through the handler its own page uses, with that page's own refusals. */

import { GOAL_OPENS_CONNECTIONS, RECUED_BUILTIN_SOURCE_ID, RpcError, type AiAutomationWhatItDoes, type IngredientManifest, type RecipeDefinition } from '@recued/contracts';
import { MIN_CRON_INTERVAL_MS, validateCronInterval } from '@recued/scheduler';

import { bundledPackName, coreFeaturePackPublishers } from '../bundled-pack-source.js';
import { liveVendorRegistry } from '../connection-convention-families.js';
import type { MailCollection } from '../collections/mail/mail-collection.js';
import { NEW_DISH_ID } from '../ai-automation/record-starts-preview.js';
import { createDish, updateDish, type DishHandlerDeps } from '../dish-handler.js';
import { andList } from '../goals/goal-automation-words.js';
import type { GoalAutomationsDeps } from '../goals/goal-automations.js';
import type { GoalSuggestHost } from '../goals/goal-suggest.js';
import type { MarketplaceCatalogue } from '../install-offers/catalogue.js';
import { matchInstallOffers, type InstalledState } from '../install-offers/match.js';
import { offersNamed, packDoes, packsThatDo } from '../install-offers/pack-list.js';
import { FIRST_CATALOGUE_WAIT_MS } from '../install-offers/source.js';
import { ownerCheckRecipeSha256 } from '../owner-check-recipe.js';
import { authoredSlotOf, bundledPackManifestOf, requirementVendor, signInLabel } from '../pack-connection-slots.js';
import { createMissingPackDepsForRecipe } from '../pack-inventory.js';
import { recipeConnectionSlots } from '../recipe-connection-choices.js';
import { createSchedule, listSchedules, updateSchedule, type ScheduleHandlerDeps } from '../schedule-handler.js';
import { resolveConnectionVendor } from '../storage/connection-store.js';
import { recipeAiSteps, recipeStepWrites } from '../trigger-preapproval-ops.js';
import { recipeTriggerDeclarations } from '../triggers/declarative-reconciler.js';
import type { CollectionContext } from './compose-collection-context.js';
import type { ExecutionContext } from './compose-execution-context.js';
import type { StorageContext } from './compose-storage-context.js';
import { arrivalOpDepsOf } from './compose-arrival-offers.js';

export interface GoalAutomationsOnServer {
  /** What a goal is told of the owner's automations, beside what its facts read. */
  readonly reads: Pick<GoalAutomationsDeps, 'groupOverlayOf' | 'recipes' | 'defaultsFor' | 'schedules' | 'pageOf' | 'stepsOf' | 'asksAi' | 'choicesOf' | 'projectOf' | 'packs'>;
  readonly host: GoalSuggestHost;
}

export interface GoalAutomationsFrom {
  readonly db: NonNullable<StorageContext['db']>;
  readonly execution: Pick<ExecutionContext, 'executeDeps' | 'executorConfig'>;
  readonly collection: Pick<CollectionContext, 'collectionRegistry'>;
  /** What the app calls the place a work record comes from ("Projects from acme"). */
  readonly sourceLabel: (source_id: string) => string | undefined;
  /** What the pages of the owner's automations change them through. */
  readonly dishes: DishHandlerDeps;
  readonly schedules: ScheduleHandlerDeps | undefined;
  readonly prompts: GoalSuggestHost['prompts'];
  /** The marketplace's packs, and whether the owner lets their AI suggest one (D-323). */
  readonly catalogue: Pick<MarketplaceCatalogue, 'ready'> | undefined;
  readonly suggestsPacks: () => boolean;
  /** What a pack made from an MCP server's tools is called. */
  readonly madePackName?: (pack_slug: string) => Promise<string | undefined>;
  /** The page of an automation that Recued's AI runs (D-410 §17.3). */
  readonly whatItDoes: (dish_id: string) => Promise<AiAutomationWhatItDoes | null>;
}

/** Of that page, what a goal is told: what it takes and does, and whether it asks first. */
const TOLD_OF_ITS_PAGE: ReadonlySet<string> = new Set(['reads', 'on_its_own']);
/** …without what its AI runs on, and how it decides and learns. */
const NOT_TOLD: ReadonlySet<string> = new Set(['model', 'grid', 'presets', 'learned', 'held', 'ai_line', 'read_to', 'following']);

/** An installed pack: the name its row has, which is a code for one that keeps records, and the one its author gave it. */
interface Installed { readonly key: string; readonly slug: string; readonly core: boolean }
const plain = (name: string): string => name.replace(/[“”"]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();
/** What a step that works with any app of its kind needs one of. */
const KINDS: Readonly<Record<string, string>> = { crm: 'a CRM', acct: 'an accounting app' };

export const goalAutomationsOnServer = (from: GoalAutomationsFrom): GoalAutomationsOnServer => {
  const { db, execution, dishes, schedules } = from;
  const { recipeStore, contractScan, localManifestStore, connectionStore, connectionOperationProfiles, projectOf } = execution.executeDeps;
  const catalogOf = (slug: string): IngredientManifest | null => execution.executorConfig.manifests.get(slug) ?? null;
  const packOf = execution.executeDeps.packManifestOf ?? bundledPackManifestOf;
  const packRows = () => contractScan?.('installed_pack', []) ?? [];
  const opDeps = arrivalOpDepsOf(catalogOf, contractScan);
  const missingPacks = createMissingPackDepsForRecipe(recipeStore, packRows, catalogOf);

  const installed = (): Installed[] => {
    const core = coreFeaturePackPublishers();
    return packRows().flatMap(({ segments: [key], value }) => {
      const { publisher, authored_pack_slug } = (value ?? {}) as { readonly publisher?: unknown; readonly authored_pack_slug?: unknown };
      if (typeof key !== 'string' || key === '') return [];
      const slug = typeof authored_pack_slug === 'string' && authored_pack_slug.trim() !== '' ? authored_pack_slug.trim() : key;
      return [{ key, slug, core: core.has(slug) && (publisher === undefined || core.get(slug) === publisher) }];
    });
  };
  /** The recipes a pack keeps for its own use. */
  const hiddenIn = (slug: string): ReadonlySet<string> =>
    new Set((packOf(slug)?.contents ?? []).flatMap((ref) => (ref.type === 'recipe' && ref.visible === false ? [ref.slug] : [])));
  const nameOf = async ({ key, slug }: Installed): Promise<string> => {
    const name = await from.madePackName?.(key) ?? packOf(slug)?.name;
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : slug.split('-').map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join(' ');
  };
  /** What starts a recipe by itself, with these settings: the events, as they are listened for. */
  const eventsOf = (recipe: RecipeDefinition, settings: Readonly<Record<string, unknown>>): string[] =>
    recipeTriggerDeclarations({ recipe_id: recipe.recipe_id, publisher_id: 'local', definition: recipe }, liveVendorRegistry(localManifestStore), settings).declarations.map(({ pattern }) => pattern);
  /** An account a recipe cannot do without and its owner has not connected: one it signs in to, or one that all that could
   *  start it comes from. `opens`: the page to connect it on. The run would skip or refuse such a step, and an event that
   *  never comes says nothing at all. */
  const unconnected = (recipe: RecipeDefinition, settings: Readonly<Record<string, unknown>>, timed: boolean): { readonly needs: string; readonly opens: string } | undefined => {
    if (contractScan === undefined || connectionStore === undefined) return undefined;
    const accounts = connectionStore.list().filter(({ kind }) => kind === 'api');
    const none = recipeConnectionSlots({ contractScan, manifests: { get: catalogOf }, enrolled: new Set(accounts.map(({ name }) => name)), displayName: () => undefined, packManifestOf: packOf, localManifestStore,
      ...(connectionOperationProfiles !== undefined ? { profiles: connectionOperationProfiles } : {}) })(recipe).find(({ connections }) => connections.length === 0);
    if (none?.family === true) return { needs: KINDS[none.slot] ?? 'an app', opens: GOAL_OPENS_CONNECTIONS };
    if (none !== undefined) {
      const fits = installed().map(({ slug }) => ({ slug, manifest: packOf(slug) }))
        .filter(({ manifest }) => (manifest?.contents ?? []).some((item) => item.type === 'composition' && authoredSlotOf(manifest, item.composition.slug) === none.slot));
      const pack = fits.find(({ slug }) => (recipe.depends_on ?? []).some((ref) => ref.endsWith(`.${slug}`))) ?? fits[0]; const name = pack?.manifest?.name;
      return { needs: signInLabel(requirementVendor(pack?.manifest) ?? none.slot, none.slot, name !== undefined ? [name] : []), opens: name ?? GOAL_OPENS_CONNECTIONS };
    }
    if (timed || recipe.auto_run !== undefined) return undefined;
    const vendors = new Set(accounts.map(resolveConnectionVendor)); const mail = from.collection.collectionRegistry.list().some(({ platform }) => platform === 'mail');
    const lacks = eventsOf(recipe, settings).map((pattern) => {
      const vendor = /^data\.connection\.api\.([^.]+)\./u.exec(pattern)?.[1];
      return vendor !== undefined ? (vendors.has(vendor) ? undefined : signInLabel(vendor, vendor, [])) : !mail && /^data\.mail(?:_fact)?\./u.test(pattern) ? 'a mailbox' : undefined;
    });
    const known = [...new Set(lacks.flatMap((one) => one ?? []))];
    return lacks.length === 0 || lacks.includes(undefined) ? undefined : { needs: andList(known, 'or'), opens: GOAL_OPENS_CONNECTIONS };
  };
  const changeOf = (dish_id: string, { settings, on }: Parameters<GoalSuggestHost['change']>[1]): Parameters<typeof updateDish>[2] => {
    const dish = dishes.store.get(dish_id); const ai = dish?.ai_automation;
    return {
      ...(settings !== undefined ? { config_overlay: { ...settings } } : {}),
      // One that Recued's AI runs is paused on its page, which keeps its cases, and goes on there.
      ...(on === undefined ? {} : ai?.switched_over !== true ? { enabled: on }
        : { ai_automation: { ...ai, paused: !on }, expected_ai_automation: ai, ...(on && dish?.enabled === false ? { enabled: true } : {}) }),
    };
  };
  const here = (): InstalledState => ({ packSlugs: new Set(installed().flatMap(({ key, slug }) => [key, slug])), hasRecipe: (recipe_id) => recipeStore.get(recipe_id) !== null });
  const marketplace = async () => (from.suggestsPacks() ? await from.catalogue?.ready(FIRST_CATALOGUE_WAIT_MS) ?? null : null);

  return {
    reads: {
      groupOverlayOf: (group_id) => dishes.groupStore?.get(group_id)?.config_overlay,
      recipes: () => {
        const packs = new Map(installed().map((pack) => [pack.key, pack])); const hidden = new Map<string, ReadonlySet<string>>(); const core = coreFeaturePackPublishers();
        return recipeStore.listStored().flatMap(({ recipe_id, pack_slug }) => {
          const pack = pack_slug === null ? undefined : packs.get(pack_slug);
          if (pack !== undefined && !hidden.has(pack.slug)) hidden.set(pack.slug, hiddenIn(pack.slug));
          // Recued's own workings are nobody's automation: its kernel's recipes, and those of what it is made of, whose packs
          // it brings itself and lists nowhere ("Forward an email", which its mail page runs).
          const workings = recipeStore.get(recipe_id)?.metadata?.author === 'recued' || (pack === undefined ? pack_slug !== null && core.has(pack_slug) : pack.core);
          if (workings || (pack !== undefined && hidden.get(pack.slug)!.has(recipe_id))) return [];
          return [{ recipe_id, ...(pack !== undefined ? { pack: pack.slug } : {}) }];
        });
      },
      defaultsFor: (recipe_id) => dishes.defaultsFor?.(recipe_id) ?? {},
      schedules: () => (schedules === undefined ? [] : listSchedules(schedules, {}).schedules),
      pageOf: async (dish_id) => Object.fromEntries(((await from.whatItDoes(dish_id))?.sections ?? []).flatMap(({ key, title, lines }) => {
        const told = lines.filter((line) => !NOT_TOLD.has(line.key) && line.unreadable !== true).map((line) => line.text);
        return TOLD_OF_ITS_PAGE.has(key) && told.length > 0 ? [[title, told]] : [];
      })),
      stepsOf: (recipe, settings) => {
        const deps = opDeps();
        // As the gates read them in a run of the owner's automation: by its times, and by each event that starts it, whose
        // words are somebody else's (D-409 ruling 8, D-416).
        const asks = new Set([undefined, ...eventsOf(recipe, settings)].flatMap((event) => recipeStepWrites(recipe, deps, { automation: true, ...(event !== undefined ? { event } : {}) }).map(({ op }) => op)));
        return recipeStepWrites(recipe, deps).map(({ op, label }) => ({ label, asks: asks.has(op) }));
      },
      asksAi: (recipe) => recipeAiSteps(recipe, opDeps()).length > 0,
      ...(projectOf !== undefined ? { projectOf: (id: string) => {
        const project = projectOf(id);
        // One of a connected service has the title somebody gave it there. With `from` its owner reads that title and a goal's AI does not.
        return project === undefined ? undefined : { id: project.id, title: project.title, ...(project.source_id === RECUED_BUILTIN_SOURCE_ID('project') ? {}
          : { from: from.sourceLabel(project.source_id) ?? 'a connected service' }) };
      } } : {}),
      choicesOf: ({ collection, sends }) => {
        const places = from.collection.collectionRegistry.list().filter((entry) => entry.platform === collection);
        if (collection === 'calendar') return places.map(({ slug }) => ({ value: slug, label: slug }));
        const boxes = (places as MailCollection[]).filter((box) => !sends || box.sendCapable).map((box) => ({ value: box.slug, label: box.accountEmail.trim() || box.slug }));
        return boxes.map((box) => (boxes.filter(({ label }) => label === box.label).length > 1 ? { ...box, label: `${box.label} (${box.value})` } : box));
      },
      packs: {
        toAdd: async (about) => {
          const packs = await marketplace();
          return packs === null ? undefined : matchInstallOffers(packs, about, here());
        },
        listed: async (turn_state, wish) => {
          const packs = await marketplace(); const lines = packs === null ? undefined : await packsThatDo(turn_state, wish);
          if (packs === null || lines === undefined) return undefined;
          const state = here();
          // By the name the marketplace has now, which a task opens it by: the list is as old as this server.
          return { add: offersNamed(packs, lines, state).map(({ offer, does }) => ({ slug: offer.slug, name: offer.name, does })), have: lines.flatMap((one) => ('slug' in one && state.packSlugs.has(one.slug) ? [one.slug] : [])) };
        },
        does: packDoes,
        here: (slug) => here().packSlugs.has(slug),
        named: async (name) => {
          const wanted = plain(name);
          if (wanted === '') return undefined;
          for (const pack of installed()) {
            const own = pack.core ? undefined : await nameOf(pack);
            if (own !== undefined && (pack.slug === wanted || plain(own) === wanted)) return { slug: pack.slug, name: own };
          }
          const found = (await marketplace())?.packs.find((pack) => pack.publisher_certified && (pack.slug === wanted || plain(pack.name) === wanted));
          return found === undefined ? undefined : { slug: found.slug, name: found.name };
        },
      },
    },
    host: {
      recipeHash: (recipe_id) => { const recipe: RecipeDefinition | null = recipeStore.get(recipe_id); return recipe === null ? null : ownerCheckRecipeSha256(recipe); },
      problem: ({ name, recipe_id, dish, settings, timed }) => {
        const missing = missingPacks(recipe_id).map((ref) => { const at = ref.indexOf('.'); return bundledPackName({ publisher: ref.slice(0, at), pack_slug: ref.slice(at + 1) }) ?? ref.slice(at + 1); });
        if (missing.length > 0) return { text: `“${name}” works with ${andList(missing.map((pack) => `“${pack}”`))}, which the user has not added.`, opens: missing[0]! };
        const install = dishes.recipeInstall?.(recipe_id) ?? null;
        if (install !== null && install.startsOnItsOwn && !install.installed) {
          return { text: `The pack “${name}” comes with is not here any more.`, ...(install.packs[0] !== undefined ? { opens: install.packs[0].name } : {}) };
        }
        const recipe = recipeStore.get(recipe_id); const lacks = recipe === null ? undefined : unconnected(recipe, settings, timed);
        if (lacks !== undefined) return { text: `“${name}” needs ${lacks.needs}, which the user has not connected.`, opens: lacks.opens };
        try {
          dishes.unattendedSettings?.assertDish({ dish_id: dish?.dish_id ?? '', recipe_id, name, config_overlay: { ...settings }, enabled: true,
            ...(dish?.connections !== undefined ? { connections: dish.connections } : {}) }, timed);
          return undefined;
        } catch (error) {
          if (error instanceof RpcError) return { text: error.message };
          throw error;
        }
      },
      badTimes: (cron) => {
        if (schedules === undefined) return 'This server keeps no schedules.';
        const check = validateCronInterval(cron, schedules.cronFloorMs ?? MIN_CRON_INTERVAL_MS);
        return check.valid ? undefined : check.error ?? 'It cannot run at these times.';
      },
      together: (work) => { db.transaction(work).immediate(); },
      make: ({ recipe_id, settings, starts }) => createDish(dishes, { recipe_id, config_overlay: { ...settings }, enabled: true }, { switchOn: starts }).dish.dish_id,
      change: (dish_id, to) => { updateDish(dishes, dish_id, changeOf(dish_id, to)); },
      times: (dish_id, cron, { schedule_id, on }) => {
        const dish = dishes.store.get(dish_id);
        if (schedules === undefined || dish === null) throw new RpcError('not_found', 'It is not here any more.', 404);
        if (schedule_id !== undefined) {
          updateSchedule(schedules, schedule_id, { cron_expression: cron, ...(on && schedules.store.get(schedule_id)?.enabled === false ? { enabled: true } : {}) });
          return;
        }
        createSchedule({ ...schedules, missingPackDepsForRecipe: missingPacks }, { recipe_id: dish.recipe_id, publisher_id: dish.publisher_id, dish_id, cron_expression: cron, enabled: on });
      },
      prompts: from.prompts,
      inTheWay: async ({ recipe_id, dish_id, settings, on, times }) => {
        const change = dish_id === undefined ? { method: 'dishes.create' as const, request: { recipe_id, config_overlay: settings, enabled: true } }
          : settings === undefined && on === undefined ? undefined
            : { method: 'dishes.update' as const, request: { dish_id, ...changeOf(dish_id, { ...(settings !== undefined ? { settings } : {}), ...(on !== undefined ? { on } : {}) }) } };
        const timed = times === undefined ? undefined : times.schedule_id === undefined
          ? { method: 'schedules.create' as const, request: { recipe_id, dish_id: dish_id ?? NEW_DISH_ID, enabled: times.on } }
          : { method: 'schedules.update' as const, request: { schedule_id: times.schedule_id, ...(times.on ? { enabled: true } : {}) } };
        const met = await dishes.conflicts?.ofChanges([change, timed].flatMap((one) => one ?? [])) ?? [];
        // Of this one: another that the same change moves says it from its own side.
        return [...new Set(met.filter((one) => one.dish_id === dish_id).flatMap(({ conflicts }) => conflicts.map(({ text }) => text)))];
      },
    },
  };
};
