/** D-247 D15.1 — the install dialog's list of the Recipes a pack offers to AIs: which of them the owner's own AI can use
 *  at the Access level picked, before anything is installed.
 *
 *  ⛔ THE SERVER'S ANSWER, READ WITH THE INSTALL'S OWN RULE (`recipesOnAfterInstall`), over this pack and the ones it brings
 *  in, since one Recipe can come in several of them. The list used to say "Installing lets the AI use 11 Recipes" whatever
 *  was picked, and at "Read only" the install left ten of them off.
 *
 *  Drawn under the choice (`renderInstallGrantPicker` `recipeList`), so a pick moves nothing above it, and each Recipe
 *  keeps its line: only the word in front of it changes. */

import {
  actionNameOrId,
  installAccessFor,
  recipeOnAfterInstall,
  recipesOnAfterInstall,
  type InstallAccessTier,
  type OwnerPackLevel,
  type OwnerRecipeSwitch,
} from '@recued/contracts';

import { ACCESS_LABEL } from './install-grant-picker.js';

/** D-247 D15 — one row of the server-resolved install preview. */
export interface InstallPreviewRecipe {
  readonly publisher_id: string;
  readonly recipe_id: string;
  readonly name: string;
  readonly grant_class: 'constraining' | 'read_adapter' | 'open_adapter' | 'unknown';
  readonly top_risk: 'read' | 'write' | 'admin' | 'destructive' | null;
  readonly operation_ids: readonly string[];
  /** D-247 D15.1 — the owner's own switch for it as it stands. Absent from a server older than 2026-12-23, where the
   *  level decides nothing for a pack that comes with Recued. */
  readonly owner_switch?: OwnerRecipeSwitch;
}

/** D-247 D15 — the recipe-disclosure list, and its `data-count`. */
export const INSTALL_RECIPE_DISCLOSURE_ATTR = 'data-recued-install-recipe-disclosure';
/** On each Recipe's line, where the server says how its switch stands: `true` when the owner's own AI can use it once this
 *  is installed at the level picked. */
export const INSTALL_RECIPE_ON_ATTR = 'data-on';

/** A pack the install brings in, at the level its row says. */
export interface BroughtInPack {
  readonly name: string;
  readonly access: InstallAccessTier;
  readonly recipes: ReadonlyArray<Required<Pick<InstallPreviewRecipe, 'recipe_id' | 'top_risk' | 'owner_switch'>>>;
}

/** The Recipes the owner's own AI has once all of it is installed. `level` is what is picked for them: this pack's level,
 *  or `none` while "You" is not ticked, which goes for the packs it brings in too. */
export const ownAiAfterInstall = (
  recipes: readonly InstallPreviewRecipe[],
  level: OwnerPackLevel,
  broughtIn: readonly BroughtInPack[],
): ReadonlySet<string> => recipesOnAfterInstall([
  { access: level, recipes },
  ...broughtIn.map((pack) => ({ access: level === 'none' ? level : pack.access, recipes: pack.recipes })),
]);

/** D-247 D10 — the consent line for one recipe the install will enable.
 *
 *  ⛔⛔ THE VERB GOES BEFORE THE TIER, and the "still asks" clause is not
 *  optional. `key-identity-brief-honeycomb` wraps `auth.read` at ADMIN tier and
 *  is a read-only brief — "grants auth.read (admin)" is TRUE and reads far
 *  scarier than the act. And every sentence in this class describes what the AI
 *  can now SEE AND CALL, never what the owner has approved: a contract grant is
 *  ACCESS, and the refund still asks. Without the trailing clause, "grants
 *  destructive" is read as consent to the act by exactly the owner this copy
 *  exists for. */
export const recipeConsentLine = (r: InstallPreviewRecipe): string => {
  if (r.grant_class === 'constraining') {
    return `${r.name} — a narrower capability than the actions it uses`;
  }
  if (r.grant_class === 'unknown') {
    // ⚠ Honest blank over a confident wrong label: what this reaches could not
    // be derived, and guessing would be a sentence the owner acts on.
    return `${r.name} — what this can reach could not be determined`;
  }
  const op = r.operation_ids[0] === undefined ? 'its action' : `“${actionNameOrId(r.operation_ids[0])}”`;
  const tier = r.top_risk ?? 'read';
  const verb = tier === 'read' ? 'read' : tier === 'write' ? 'write' : tier === 'admin' ? 'administer' : 'destroy';
  return r.grant_class === 'read_adapter'
    ? `${r.name} — lets the AI ${verb} via ${op} (${tier}) with no added constraint`
    : `${r.name} — lets the AI ${verb} via ${op} (${tier}) with no added constraint; each call still asks`;
};

/** "your own AI can use 1 of this Pack’s 11 Recipes", for a pack's own dialog and for its row where another brings it in. */
export const ownAiCanUse = (on: number, total: number, whose: string): string => {
  if (total === 1) return `your own AI ${on === 1 ? 'can' : 'can’t'} use ${whose} Recipe`;
  if (on === total) return `your own AI can use all ${total} of ${whose} Recipes`;
  return `your own AI can use ${on === 0 ? 'none' : on} of ${whose} ${total} Recipes`;
};

/** Why a Recipe's line says what it says, where the level picked decides it only in part or not at all. */
const why = (recipe: InstallPreviewRecipe, level: OwnerPackLevel, broughtIn: readonly BroughtInPack[]): string | undefined => {
  const { on, stays } = recipe.owner_switch!;
  if (stays === 'set') return on ? 'You turned it on, so it stays on.' : 'You turned it off, so it stays off.';
  if (stays === 'other_pack') return 'Another Pack you have includes it, so it stays on.';
  const from = level === 'none' || recipeOnAfterInstall(recipe, level)
    ? undefined
    : broughtIn.find((pack) => pack.recipes.some((its) => its.recipe_id === recipe.recipe_id && recipeOnAfterInstall(its, pack.access)));
  if (from !== undefined) return `${from.name} includes it too, at “${ACCESS_LABEL[from.access]}”.`;
  const needs = installAccessFor(recipe.top_risk);
  return needs === 'read' ? undefined : `Needs “${ACCESS_LABEL[needs]}”.`;
};

/** D-247 D15 — name the recipes, never just a number. "3 recipes will be
 *  enabled" tells the owner nothing they can act on; the names are what let them
 *  cancel, pick another level, or go change one afterwards. */
export const renderInstallRecipeList = ({ document: doc, recipes, level, broughtIn, isUpdate }: {
  readonly document: Document;
  readonly recipes: readonly InstallPreviewRecipe[];
  readonly level: OwnerPackLevel;
  readonly broughtIn: readonly BroughtInPack[];
  /** An update: a Recipe this turns on or off says so, since the owner's AI has it, or not, now. */
  readonly isUpdate: boolean;
}): HTMLElement => {
  const box = doc.createElement('div');
  box.setAttribute(INSTALL_RECIPE_DISCLOSURE_ATTR, '');
  box.setAttribute('data-count', String(recipes.length));
  box.className = 'pid-recipe-disclosure';
  const head = doc.createElement('p');
  head.className = 'pid-recipe-disclosure-head';
  box.appendChild(head);
  const list = doc.createElement('ul');
  list.className = 'pid-recipe-disclosure-list';
  box.appendChild(list);

  // ⛔ An older server sends no switch, and what the level would do there is not known: the list as it was.
  const known = recipes.every((recipe) => recipe.owner_switch !== undefined);
  const onAfter = ownAiAfterInstall(recipes, level, broughtIn);
  const on = recipes.filter(({ recipe_id }) => onAfter.has(recipe_id)).length;
  // ⚠ "can use", not "approved" — the switch is ACCESS and nothing else.
  head.textContent = !known
    ? recipes.length === 1 ? 'Installing lets the AI use 1 Recipe:' : `Installing lets the AI use ${recipes.length} Recipes:`
    : `${level === 'none' ? 'Without “You” ticked in step 2' : `At “${ACCESS_LABEL[level]}”`}, ${ownAiCanUse(on, recipes.length, 'this Pack’s')}:`;

  for (const recipe of recipes) {
    const li = doc.createElement('li');
    li.setAttribute('data-recipe', recipe.recipe_id);
    li.setAttribute('data-class', recipe.grant_class);
    list.appendChild(li);
    if (!known) {
      li.textContent = recipeConsentLine(recipe);
      continue;
    }
    const after = onAfter.has(recipe.recipe_id);
    li.setAttribute(INSTALL_RECIPE_ON_ATTR, String(after));
    const changes = isUpdate && after !== recipe.owner_switch!.on;
    if (changes) li.setAttribute('data-changes', '');
    const state = doc.createElement('span');
    state.className = 'pid-recipe-state';
    state.textContent = changes ? `Turns ${after ? 'on' : 'off'}` : after ? 'On' : 'Off';
    li.appendChild(state);
    const text = doc.createElement('span');
    text.className = 'pid-recipe-text';
    text.textContent = recipeConsentLine(recipe);
    li.appendChild(text);
    const reason = why(recipe, level, broughtIn);
    if (reason !== undefined) {
      const note = doc.createElement('span');
      note.className = 'pid-recipe-why';
      note.textContent = reason;
      li.appendChild(note);
    }
  }
  return box;
};
