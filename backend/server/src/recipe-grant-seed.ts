/** D-247 D8 + D14 — the recipe grant SEED and PURGE, on one seam.
 *
 *  ## Why the store's mutation hook and not the install path
 *
 *  The spec's first draft seeded "at install". That is too narrow by five
 *  producers and one existing corpus. `RecipeStore.save` has SEVEN non-test
 *  callers and only two are a pack install — `recipe.save` (`'inline'`, the owner
 *  authoring in Kitchen), `element-watch-handler`, `mcp-server`'s
 *  `recued_saveRecipe`, `recipe.installBySlug`, `records/install-coordinator`,
 *  `ingredient-authoring/install-composition`. An owner who writes a recipe today
 *  gets it in the catalog; install-only seeding would be a REGRESSION on that
 *  path, not a tightening.
 *
 *  ⇒ One seam. A per-call-site sweep has no completion criterion: the eighth
 *  producer lands next month and nobody adds the seventh hook.
 *
 *  ## ⛔⛔ INSERT-IF-ABSENT, NEVER UPSERT
 *
 *  The grant store reads `granted:false` as an EXPLICIT REVOKE and absence as
 *  "apply the author default". Writing unconditionally would let a pack update, a
 *  pair sync, or a re-save reopen a recipe the owner turned off — and D14's
 *  "an owner's revoke survives every update" depends on exactly this.
 *
 *  ## ⛔ THE DELETE BRANCH IS THE PURGE (D14)
 *
 *  `fireOnMutated` fires on save, update AND delete. That is not an obstacle to
 *  route around, it is what makes this seam cover every way a recipe can LEAVE —
 *  including the two uninstall paths (`pack-uninstall-handler` and the bulk-pack
 *  engine's `markUninstalled`) and whichever is added next. A grant naming a
 *  recipe this server no longer has refers to nothing.
 *
 *  ⛔ A RECIPE THAT COMES WITH RECUED DOES NOT LEAVE WITH ITS PACK: its saved copy
 *  goes and the shipped one is there again, so its switch stays as it is
 *  ({@link onOnceItsPackGoes}). Until 2026-12-23 a removal wrote it back to its
 *  author's word, which turned on for the owner's AI what "Read only" had off, and
 *  what the owner had turned off themselves.
 *
 *  ## No marker, and the reason is better than a marker
 *
 *  An earlier draft gated the corpus scan behind a one-time marker, to stop a
 *  boot re-grant undoing D14's purge. It cannot happen: a purge only ever
 *  accompanies the recipe LEAVING the store, so the scan (which walks
 *  `store.ids()`) never sees it again; and a revoke leaves a `granted:false` row,
 *  which insert-if-absent skips. The scan is idempotent by construction.
 *  ⇒ Pinned by test rather than hidden behind a flag — a marker would have made
 *  the property invisible instead of true. */

import { isDeepStrictEqual } from 'node:util';

import { isRecipeChatExposed } from '@recued/recipes';
import type { InstallAccessTier, OwnerPackLevel, OwnerRecipeSwitch, RecipeDefinition } from '@recued/contracts';
import {
  INSTALL_ACCESS_TIERS,
  installAccessCovers,
  installAccessFor,
  isKeyAuthorityContract,
  isRecipeGrantEntry,
  OWNER_CONTRACT_ID,
  recipeGrantEntry,
} from '@recued/contracts';

import { recipeTopRisk, type RecipeRiskLookups } from './pack-install-preview.js';

import { createContractDefinitionStore, type ContractDefinitionStore } from './storage/contract-definition-store.js';
import { createContractGrantEntryStore, packsSharing, type ContractGrantEntryStore, type GrantEntryRow } from './storage/contract-grant-entry-store.js';
import type { ContractStore } from './storage/contract-store.js';
import { recipeGrantKeyFor } from './recipe-grant-identity.js';
import type { RecipeStore } from './recipe-store.js';

export interface RecipeGrantSeedDeps {
  store: RecipeStore;
  grants: ContractGrantEntryStore;
  now: () => number;
}

/** Seed one recipe's grant row if it has none, or PURGE it if the recipe is gone.
 *  Safe to call on any mutation; returns what it did, for tests and logging. */
export const syncRecipeGrant = (
  deps: RecipeGrantSeedDeps,
  recipe_id: string,
  /** ⛔⛔ `from_mutation` DISTINGUISHES A CALLER, NOT A STATE. "No stored row but the
   *  recipe still resolves" means two different things depending on who is asking.
   *  From the MUTATION HOOK it means a saved copy was just removed and the bundled
   *  body resurfaced. From the CORPUS SCAN it means an ordinary bundled recipe that
   *  never had a row, and there is nothing to do but give it a switch if it has none.
   *
   *  Measured before this existed: a real boot re-wrote all 2,264 rows, twice,
   *  in 1.7s then 3.4s — the pass was not idempotent at all, and every owner
   *  revoke of a bundled recipe was reopened on the next start. The unit test
   *  missed it because its fixture used `store.save` (SQLite rows) where
   *  production is overwhelmingly bundled. */
  opts?: { readonly from_mutation?: boolean },
): 'seeded' | 'purged' | 'kept' | 'no_identity' => {
  const recipe = deps.store.get(recipe_id);
  // ⛔⛔ THE STORED ROW, NOT `get`, DECIDES WHETHER THE SUBJECT WENT AWAY.
  // `store.get` falls back to the BUNDLED definition when the SQLite row is
  // gone, so a pack-installed recipe that shadowed a bundled one still resolves
  // after uninstall — and keying the purge on `get` took the keep branch and
  // left another publisher's grant live beside the shipped recipe's. Codex review
  // finding 3.
  const storedRow = typeof deps.store.getStored === 'function'
    ? deps.store.getStored(recipe_id)
    : null;
  const bundledOnly = storedRow === null && recipe !== null;

  const switches = () => switchesOf(recipe_id, deps.grants.listForContract(OWNER_CONTRACT_ID));

  // A recipe that still resolves from the BUNDLE is not gone — it reverted to the
  // shipped body.
  if (bundledOnly) {
    const key = recipeGrantKeyFor(deps.store, recipe_id, recipe);
    if (key === undefined) return 'no_identity';
    if (opts?.from_mutation !== true) {
      // Corpus scan over an ordinary bundled recipe: insert-if-absent, like every
      // other seed. ⛔⛔⛔ AND NO SWEEP OF ITS OTHER ADDRESSES: it once ran here too and
      // CLEARED the row it was about to re-add, so every boot wiped the owner's revoke
      // of a bundled recipe and reseeded the author default. Measured on the real
      // corpus: 2,264 rows rewritten on pass 1 AND pass 2, i.e. not idempotent at all.
      return deps.grants.setIfAbsent(OWNER_CONTRACT_ID, key, offeredToAIs(recipe), deps.now())
        ? 'seeded'
        : 'kept';
    }
    // Its saved copy was just removed. Its own switch stays; that of a copy another
    // publisher had in its place goes, and what it had off is off here, for the reason
    // it was.
    const standing = switches();
    const on = onOnceItsPackGoes(standing, recipe);
    for (const { entry_key } of standing) if (entry_key !== key) deps.grants.clear(OWNER_CONTRACT_ID, entry_key);
    const own = standing.find(({ entry_key }) => entry_key === key);
    if (own?.granted === on) return 'kept';
    const why = (own ?? standing.find(({ granted }) => !granted))?.decided_by;
    deps.grants.set(OWNER_CONTRACT_ID, key, on, deps.now(), undefined, why);
    return 'seeded';
  }

  if (recipe === null) {
    // ── D14 — THE SUBJECT IS GONE, SO THE GRANT REFERS TO NOTHING ──────────
    //
    // ⛔⛔ PURGE BY SUBJECT, NOT BY A RECONSTRUCTED ADDRESS. The hook fires
    // AFTER the row is deleted, so `recipeGrantKeyFor` has nothing left to read
    // — no stored `publisher_id`, no `metadata.author` — and returns undefined.
    // Forming the key here would silently purge NOTHING and leave exactly the
    // orphan this branch exists to remove. Found by the test below; the first
    // implementation did precisely that and reported success.
    //
    // ⚠ Scanning also fixes a case the key never could: a recipe re-saved under
    // a DIFFERENT publisher leaves a stale row at the old address, and only a
    // subject-keyed sweep can see it.
    const stale = switches();
    for (const { entry_key } of stale) deps.grants.clear(OWNER_CONTRACT_ID, entry_key);
    return stale.length > 0 ? 'purged' : 'no_identity';
  }

  const key = recipeGrantKeyFor(deps.store, recipe_id, recipe);
  // No publisher ⇒ no grant address. Never invent one: a guessed publisher mints
  // a key that answers for a recipe nobody published.
  if (key === undefined) return 'no_identity';

  // ⛔ SWEEP ANY OTHER ADDRESS FOR THE SAME SUBJECT. A save can change a recipe's
  // `publisher_id` (`recipe-store.ts`'s upsert overwrites it), and the mutation
  // hook carries only the id — so the old `recipe.<oldPublisher>/<id>` row would
  // linger. Failure it prevents: R is granted under A, re-saved under B, the B
  // identity is revoked, R is saved under A again, and the stale `true`
  // reattaches with no owner decision. Codex review finding 5.
  const others = switches().filter(({ entry_key }) => entry_key !== key);
  for (const { entry_key } of others) deps.grants.clear(OWNER_CONTRACT_ID, entry_key);

  // INSERT-IF-ABSENT, in ONE statement. A `get`-then-`set` pair is not atomic
  // across PROCESSES — the two boot paths share a WAL database — and the losing
  // interleaving overwrites an explicit revoke with the seed's value.
  if (deps.grants.get(OWNER_CONTRACT_ID, key) !== undefined) return 'kept';

  const stored = typeof deps.store.getStored === 'function'
    ? deps.store.getStored(recipe_id)
    : null;
  // ⛔ `user_authored` decides the DEFAULT and a bare `false` hides every recipe
  // the owner wrote in Kitchen — the exact regression this module exists to
  // prevent. `'inline'` is the authoring source; a bundled recipe has no stored
  // row at all, which is correctly NOT owner-authored rather than a lookup miss.
  const user_authored = stored?.source === 'inline';
  // ⛔ WHAT WAS OFF AT THE OTHER ADDRESS STAYS OFF (D-182, amended 2026-12-23), as when a pack goes. An update from the
  // marketplace over the owner's own recipe turned on for their AI what they had off. Once the owner makes a recipe their
  // own, only what they turned off by hand counts, not its author's word: what they write is on.
  const off = others.find(({ granted, decided_by }) => !granted && (decided_by === 'hand' || !user_authored));
  const wrote = deps.grants.setIfAbsent(
    OWNER_CONTRACT_ID,
    key,
    off === undefined && isRecipeChatExposed(recipe, { user_authored }),
    deps.now(),
    off?.decided_by,
  );
  return wrote ? 'seeded' : 'kept';
};

/** Give a copy of one of the owner's recipes the switch theirs has, BEFORE it is saved: the hook would have it on for their AI,
 *  as anything they write, where they had theirs off. */
export const copyRecipeSwitch = (
  { grants, now }: Pick<RecipeGrantSeedDeps, 'grants' | 'now'>,
  own: { readonly publisher_id: string; readonly recipe_id: string },
  copy_id: string,
): void => {
  const row = grants.getRow(OWNER_CONTRACT_ID, recipeGrantEntry(own.publisher_id, own.recipe_id));
  if (row !== undefined) grants.setIfAbsent(OWNER_CONTRACT_ID, recipeGrantEntry(own.publisher_id, copy_id), row.granted, now(), row.decided_by);
};

/** Walk every recipe the server already holds and seed what has no row.
 *
 *  ⚠ This is NOT the boot reconcile and must never become it. `reconcileOwnerGrants`
 *  materialises from COMPILED registries because "new ops arrive ONLY via a server
 *  source-code update … deterministic, never a runtime event". Recipes arrive at
 *  runtime, so they are seeded on the mutation seam; this covers only the corpus
 *  that predates the seam existing. Idempotent — a second run writes nothing. */
export const seedExistingRecipeCorpus = (deps: RecipeGrantSeedDeps): number => {
  let seeded = 0;
  for (const recipe_id of deps.store.ids()) {
    if (syncRecipeGrant(deps, recipe_id) === 'seeded') seeded += 1;
  }
  return seeded;
};

/** Wire the seam + run the corpus pass. ⛔ Registered UNCONDITIONALLY at boot: a
 *  conditional registration is how the trigger reconciler's hook ended up
 *  depending on `eventTriggersBundle || watchBundle`, and a grant seed that runs
 *  only on some installs is a catalog that is empty on the others. */
export const installRecipeGrantSeed = (deps: RecipeGrantSeedDeps): number => {
  deps.store.addOnMutated((recipe_id) => {
    syncRecipeGrant(deps, recipe_id, { from_mutation: true });
  });
  return seedExistingRecipeCorpus(deps);
};

// ════════════════════════════════════════════════════════════════
// D-247 D15.1 — the Access level an install picks for the owner's own AI
// ════════════════════════════════════════════════════════════════

export interface PackRecipe {
  readonly recipe_id: string;
  readonly publisher_id: string;
  readonly recipe: RecipeDefinition;
}

/** A pack as this server keeps it: the name it is installed under, which a switch remembers its level by, and every name
 *  its recipes may be saved under. Both are its slug, and a Records pack is installed under its own catalog. */
export interface InstalledAs {
  readonly name: string;
  readonly filedUnder: readonly string[];
}

// Pack content, so `user_authored` is false — the same call the mutation hook makes.
const offeredToAIs = (recipe: RecipeDefinition): boolean => isRecipeChatExposed(recipe, { user_authored: false });

type ListedSwitch = ReturnType<ContractGrantEntryStore['listForContract']>[number];

/** A recipe's switches on the owner's own contract: one, or one for each publisher it was saved under. The match is exact:
 *  a `recipe_id` cannot contain `/`, the same property `grantingRecipeEntry` relies on for `allowed_tools`. */
const switchesOf = (recipe_id: string, listed: readonly ListedSwitch[]): readonly ListedSwitch[] =>
  listed.filter(({ entry_key }) => isRecipeGrantEntry(entry_key) && entry_key.endsWith(`/${recipe_id}`));

/** D-247 D14, amended 2026-12-23 — whether the owner's own AI has a recipe that comes with Recued once its saved copy goes
 *  with its pack, by the owner's switches as they stand before that.
 *
 *  ⛔ WHAT IS OFF STAYS OFF, whoever turned it off, and whoever published the copy that goes: removing a pack gives the
 *  owner's AI nothing it did not have.
 *
 *  What is on stays on where the shipped copy's author offers it to AIs. That copy can be an older one that they do not.
 *  There only what the owner turned on by hand stays on: a level turns on only what the author offers, and a switch that
 *  says nothing is their word on the copy that goes. */
export const onOnceItsPackGoes = (listed: readonly ListedSwitch[], shipped: RecipeDefinition): boolean => {
  const standing = switchesOf(shipped.recipe_id, listed), author = shipped.metadata?.author;
  const itsOwn = ({ entry_key }: ListedSwitch): boolean => !!author && entry_key === recipeGrantEntry(author, shipped.recipe_id);
  return offeredToAIs(shipped)
    ? standing.every(({ granted }) => granted)
    : standing.some((row) => row.granted && row.decided_by === 'hand' && itsOwn(row));
};

const levelCovers = (level: OwnerPackLevel, recipe: RecipeDefinition, lookups: RecipeRiskLookups): boolean =>
  level !== 'none' && installAccessCovers(level, recipeTopRisk(recipe, lookups));

/** Whether an install at this level turns a pack's recipe on for an AI: its author offers it to them, and the level
 *  covers what it may do. The install sheet lists the same ones (`buildPackInstallPreview`, `recipeOnAfterInstall`). */
const turnedOnByInstall = ({ recipe }: PackRecipe, level: OwnerPackLevel, lookups: RecipeRiskLookups): boolean =>
  offeredToAIs(recipe) && levelCovers(level, recipe, lookups);

/** D-196 R6 — the ones a seller's customers get of a pack shared with them at this level, by the name their keys read.
 *  Until 2026-12-31 they got them all: at "Read only" too, the ones that change something. */
export const recipesForCustomers = (recipes: ReadonlyArray<PackRecipe>, access: InstallAccessTier, lookups: RecipeRiskLookups): string[] =>
  recipes.filter(({ recipe }) => levelCovers(access, recipe, lookups)).map(({ publisher_id, recipe_id }) => `${publisher_id}/${recipe_id}`);

/** D-247 D15.1 — write the switch of each pack recipe that has none yet, at the owner's
 *  chosen level, BEFORE the recipes are saved.
 *
 *  ⛔⛔ THE ORDERING IS THE MECHANISM, AND IT IS WHY THIS EXISTS AT ALL. The
 *  ordinary seed rides `RecipeStore`'s mutation hook, which knows only a
 *  `recipe_id` — the install dialog's answer is nowhere in scope there, so a pack
 *  recipe would be on from its author's word ALONE from the moment it is saved.
 *  Writing here, first, and letting the hook's INSERT-IF-ABSENT no-op afterwards,
 *  is what carries the answer across without threading ambient install state
 *  through the store.
 *
 *  ⚠ The hook is still the general seam and still covers every other producer.
 *  This is the one path that has an extra fact to contribute.
 *
 *  ⛔ Insert-if-absent HERE TOO: a recipe the owner turned off stays off. A switch that
 *  is there already is `followPackLevel`'s, once the recipes are saved. */
export const seedPackRecipeGrants = (
  deps: RecipeGrantSeedDeps & RecipeRiskLookups,
  pack: InstalledAs,
  recipes: ReadonlyArray<PackRecipe>,
  level: OwnerPackLevel,
): number => {
  let seeded = 0;
  for (const entry of recipes) {
    const wrote = deps.grants.setIfAbsent(
      OWNER_CONTRACT_ID,
      recipeGrantEntry(entry.publisher_id, entry.recipe_id),
      turnedOnByInstall(entry, level, deps),
      deps.now(),
      { [pack.name]: level },
    );
    if (wrote) seeded += 1;
  }
  return seeded;
};

/** One of the owner's own recipe switches as an install of a pack finds it, with the levels it remembers. */
export interface OwnerSwitchBefore extends OwnerRecipeSwitch {
  /** What was picked for this pack at its last install. */
  readonly level?: OwnerPackLevel;
  /** What was picked for each other pack they have that includes the recipe. */
  readonly others: Readonly<Record<string, OwnerPackLevel>>;
}

/** The owner's own switches for a pack's recipes, by recipe id, and why an install of the pack leaves one as it is, where
 *  it does.
 *
 *  ⛔ READ THEM BEFORE THE RECIPES ARE SAVED: a save moves the date an old switch is told by, and the pack it is filed
 *  under.
 *
 *  A switch says what decided it (`decided_by`). One from before 2026-12-23 does not, and follows the level only where it
 *  is the server's own writing: an install wrote it at the moment it saved the recipe, or it is a recipe that comes with
 *  Recued and stands as its author had it, which is what the server writes when it starts. Any other was changed by
 *  someone, so it stays.
 *
 *  ⛔ ONE RECIPE CAN COME IN SEVERAL PACKS AND HAS ONE SWITCH, so it stays on while the level picked for another pack
 *  they have covers it. A pack from before 2026-12-23 has no level to go by: what it has on stays on. */
export const ownerSwitchesBefore = (
  deps: Pick<RecipeGrantSeedDeps, 'store' | 'grants'> & RecipeRiskLookups & { readonly isInstalled: (name: string) => boolean },
  pack: InstalledAs,
  recipes: ReadonlyArray<PackRecipe>,
): ReadonlyMap<string, OwnerSwitchBefore> => {
  const out = new Map<string, OwnerSwitchBefore>();
  for (const { recipe_id, publisher_id, recipe } of recipes) {
    const row = deps.grants.getRow(OWNER_CONTRACT_ID, recipeGrantEntry(publisher_id, recipe_id));
    if (row === undefined) continue;
    const { granted: on, set_at, decided_by } = row;
    const levels: Readonly<Record<string, OwnerPackLevel>> = typeof decided_by === 'object' ? decided_by : {};
    const others = Object.fromEntries(Object.entries(levels)
      .filter(([name]) => !pack.filedUnder.includes(name) && deps.isInstalled(name)));
    const saved = deps.store.getStored(recipe_id);
    const writtenByTheServer = (): boolean => {
      if (saved !== null && saved.installed_at === set_at) return true;
      const shipped = deps.store.getBundled(recipe_id) === null ? null : deps.store.get(recipe_id);
      return shipped !== null && on === offeredToAIs(shipped);
    };
    const anotherPackHasItOn = (): boolean => {
      const from = saved?.pack_slug ?? null;
      return (from !== null && !pack.filedUnder.includes(from) && levels[from] === undefined)
        || Object.values(others).some((level) => levelCovers(level, recipe, deps));
    };
    const stays = decided_by === 'hand' || (decided_by === undefined && !writtenByTheServer())
      ? 'set' as const
      : on && anotherPackHasItOn() ? 'other_pack' as const : undefined;
    // A level decides nothing for one its author kept from AIs, so its switch still says the one it was saved at.
    const had = deps.store.get(recipe_id);
    const level = had !== null && !offeredToAIs(had) ? undefined : pack.filedUnder.map((name) => levels[name]).find((picked) => picked !== undefined);
    out.set(recipe_id, { on, others, ...(stays === undefined ? {} : { stays }), ...(level === undefined ? {} : { level }) });
  }
  return out;
};

/** D-247 D15.1 — the owner's own AI follows the level picked for a pack, once its recipes are saved: each recipe its
 *  author offers to AIs is on when the level covers what it may do, and off when it does not.
 *
 *  ⛔ UNTIL 2026-12-23 THE LEVEL DECIDED NOTHING FOR A PACK THAT COMES WITH RECUED. The server writes a switch for every
 *  recipe it ships when it starts, from the author's word alone, and an install only filled in what was missing. So
 *  CSV Toolkit at "Read only" left on all ten of its recipes that change a file, under a sheet that said "for you, it
 *  decides which of this Pack's workflows you can use".
 *
 *  ⛔ WHAT THE OWNER SET BY HAND STAYS (D14), AND SO DOES WHAT ANOTHER PACK HAS ON, and the sheet says which those are
 *  (`owner_switch`).
 *
 *  `picked` undefined is an update nobody picked a level for (a pack another one brought up to date): the pack keeps the
 *  level of its last install, read against each recipe as it is now. Where that is not known, a switch that is there
 *  stays as it is, and a recipe new to this server starts at "Read only". ⛔ Which its switch does not remember as the
 *  pack's level: the next such update would take the others down to it (until 2027-01-01). */
export const followPackLevel = (
  deps: Pick<RecipeGrantSeedDeps, 'grants' | 'now'> & RecipeRiskLookups,
  pack: InstalledAs,
  recipes: ReadonlyArray<PackRecipe>,
  before: ReadonlyMap<string, OwnerSwitchBefore>,
  picked: OwnerPackLevel | undefined,
): void => {
  const known = picked ?? levelAtLastInstall(before) ?? (before.size === 0 ? 'read' : undefined);
  for (const entry of recipes) {
    const was = before.get(entry.recipe_id);
    const level = known ?? (was === undefined ? 'read' : undefined);
    if (level === undefined || was?.stays === 'set' || !offeredToAIs(entry.recipe)) continue;
    const key = recipeGrantEntry(entry.publisher_id, entry.recipe_id);
    const on = was?.stays === 'other_pack' || turnedOnByInstall(entry, level, deps);
    const decided_by = { ...was?.others, ...(known === undefined ? {} : { [pack.name]: known }) };
    const row = deps.grants.getRow(OWNER_CONTRACT_ID, key);
    if (row?.granted === on && isDeepStrictEqual(row.decided_by, decided_by)) continue;
    deps.grants.set(OWNER_CONTRACT_ID, key, on, deps.now(), undefined, decided_by);
  }
};

/** The level picked at the pack's last install, as its switches remember it. Each install writes the same one on all of
 *  them; should they ever differ, the lowest, which gives out the least. */
const levelAtLastInstall = (switches: ReadonlyMap<string, OwnerSwitchBefore>): OwnerPackLevel | undefined => {
  const levels = new Set([...switches.values()].map(({ level }) => level));
  return (['none', ...INSTALL_ACCESS_TIERS] as const).find((level) => levels.has(level));
};

/** D-247 D15.1 — what is known of the level an installed pack's recipes are at. Starting every update at "Read only" would
 *  take away what the owner's AI uses today, on nobody's word.
 *
 *  `picked` is what its last install picked, where the pack's row remembers it, or, from before it did, the owner's own
 *  switches.
 *
 *  `startsAt` is where an update's choice starts, where the pack's actions cannot tell (`currentPackAccess`): at the level
 *  picked, else, for a pack whose level decides nothing but its recipes (`onlyRecipes`), at the lowest that covers every one
 *  that is on now: for the apps it is shared with, else for a seller's customers, or, shared with nobody, for the owner,
 *  leaving out what stays on whatever is picked. A pack with actions of its own is never raised by its recipes: that would
 *  give out actions nobody picked.
 *
 *  `customers` is the lowest level that covers all that a seller's customers have of them. ⛔ It says what to leave them
 *  where no level is remembered, and is none that was picked: until 2026-12-31 they were given every recipe.
 *
 *  ⛔ `includes` ARE THE RECIPES ITS MANIFEST NAMES, for the ones another pack saved: a starter pack can have all of its
 *  own under the packs it brought in, and none under itself. */
export const packRecipeAccess = (
  deps: { readonly store: RecipeStore; readonly contractStore: ContractStore; readonly isInstalled: (name: string) => boolean } & RecipeRiskLookups,
  pack: InstalledAs & { readonly includes: readonly string[]; readonly onlyRecipes: boolean; readonly picked: InstallAccessTier | undefined },
): { readonly picked?: InstallAccessTier; readonly startsAt?: InstallAccessTier; readonly customers?: InstallAccessTier } => {
  const ids = new Set([...pack.filedUnder.flatMap((name) => deps.store.listForPack(name)), ...pack.includes]);
  const saved = [...ids].flatMap((recipe_id): PackRecipe[] => {
    const recipe = deps.store.get(recipe_id);
    const publisher_id = deps.store.getStored(recipe_id)?.publisher_id;
    return recipe === null || publisher_id === undefined ? [] : [{ recipe_id, publisher_id, recipe }];
  });
  const recipes = saved.filter(({ recipe }) => offeredToAIs(recipe));
  const switches = ownerSwitchesBefore({ ...deps, grants: createContractGrantEntryStore(deps.contractStore) }, pack, recipes);
  const last = pack.picked ?? levelAtLastInstall(switches);
  const picked = last === 'none' ? undefined : last;
  const contracts = new Map(createContractDefinitionStore(deps.contractStore).list().map((contract) => [contract.contract_id, contract]));
  const shares = deps.contractStore.scan('contract_grant', []).flatMap(({ segments: [contract_id = '', entry_key = ''], value }) => {
    const row = value as Partial<GrantEntryRow> | null;
    return contract_id !== OWNER_CONTRACT_ID && row?.granted === true && packsSharing(row).some((name) => pack.filedUnder.includes(name))
      ? [{ contract: contracts.get(contract_id), entry_key }]
      : [];
  });
  const apps = new Set(shares.flatMap(({ contract, entry_key }) => (contract && isKeyAuthorityContract(contract) ? [entry_key] : [])));
  const customers = new Set(shares.flatMap(({ contract, entry_key }) => (contract?.grant_kind === 'customer_instance' ? [entry_key] : [])));
  const customersHave = ({ recipe_id, publisher_id }: PackRecipe): boolean => customers.has(`${publisher_id}/${recipe_id}`);
  const isOn = (entry: PackRecipe): boolean => {
    // ⛔ The apps' first: a customer given the pack before 2026-12-31 has every recipe of it, whatever was picked.
    if (apps.size > 0) return apps.has(recipeGrantEntry(entry.publisher_id, entry.recipe_id));
    if (shares.length > 0) return customersHave(entry);
    const now = switches.get(entry.recipe_id);
    return now?.on === true && now.stays === undefined;
  };
  const covering = (on: readonly PackRecipe[]): InstallAccessTier =>
    INSTALL_ACCESS_TIERS[Math.max(0, ...on.map(({ recipe }) => INSTALL_ACCESS_TIERS.indexOf(installAccessFor(recipeTopRisk(recipe, deps)))))]!;
  const startsAt = recipes.length === 0 ? undefined : picked ?? (pack.onlyRecipes ? covering(recipes.filter(isOn)) : undefined);
  const theirs = saved.filter(customersHave);
  return {
    ...(picked === undefined ? {} : { picked }),
    ...(startsAt === undefined ? {} : { startsAt }),
    ...(theirs.length === 0 ? {} : { customers: covering(theirs) }),
  };
};

/** The same recipes, turned on for each app a pack is shared with.
 *
 *  An app's key reads a recipe's own switch (`recipe.<publisher>/<recipe>`, D-327), and an install wrote only the name a
 *  seller's customer reads. So a pack shared with every app brought its actions and none of its recipes, while its sheet
 *  said they may do both (until 2026-12-23).
 *
 *  ⛔ `check` is the one a switch turned on by hand goes through (`checkAgreementKeyGrant`): what one call may cost, and a
 *  recipe that works on the owner's records without first refusing whoever has no contract (D-221 §3.3). What it refuses
 *  stays off, and without it nothing is turned on.
 *  ⛔ A switch the owner set by hand stays as they set it (`setForSourcePack`), and the rows go with the last pack that
 *  shares them (`clearForSourcePack`), so an install writes them again each time.
 *
 *  Returns what stayed off, and why. */
export const turnOnPackRecipesForApps = (
  deps: {
    readonly grants: Pick<ContractGrantEntryStore, 'setForSourcePack'>;
    readonly check: ((contract_id: string, entry_key: string) => void) | undefined;
    readonly now: () => number;
  } & RecipeRiskLookups,
  contracts: ReturnType<ContractDefinitionStore['list']>,
  recipes: ReadonlyArray<PackRecipe>,
  access: InstallAccessTier,
  sourcePack: string,
): ReadonlyArray<{ readonly recipe_id: string; readonly why: string }> => {
  const apps = contracts.filter(isKeyAuthorityContract);
  if (apps.length === 0) return [];
  const refused: { recipe_id: string; why: string }[] = [];
  for (const entry of recipes) {
    if (!turnedOnByInstall(entry, access, deps)) continue;
    const entry_key = recipeGrantEntry(entry.publisher_id, entry.recipe_id);
    try {
      if (deps.check === undefined) throw new Error('it could not be checked for an app');
      // The recipe is what is checked, not the app: once for them all.
      deps.check(apps[0]!.contract_id, entry_key);
    } catch (error) {
      refused.push({ recipe_id: entry.recipe_id, why: error instanceof Error ? error.message : String(error) });
      continue;
    }
    for (const app of apps) deps.grants.setForSourcePack(app.contract_id, entry_key, true, deps.now(), sourcePack);
  }
  return refused;
};
