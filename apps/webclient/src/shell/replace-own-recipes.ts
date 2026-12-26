/** D-182, amended 2026-12-23 — a pack's recipe, or the marketplace's version, would take the place of one the owner wrote or
 *  changed, under the same id. The server refuses such an install and names the recipes (`failure.own_recipes`,
 *  `failure.own_recipe`). This asks the owner, and sends the same install again with their answer. Removing the pack brings
 *  theirs back; after an update from the marketplace nothing would, so there they can keep both.
 *
 *  It wraps the connection, as the warning about AI automations does and with that warning's dialog, so an install from
 *  Packs, one that comes with a recipe from Discover and an update there all ask. Cancel ends the call the same way
 *  (`aborted`): nothing was installed, and the screen stays as it was. */
import {
  RpcError,
  type AiAutomationRecordStartsWarning,
  type BulkPackInstallResultLike,
  type ReplacedOwnRecipe,
} from '@recued/contracts';

import { openRecordStartsWarning } from '../automation/record-starts-warning.js';

const INSTALLS: ReadonlySet<string> = new Set(['packs.install', 'packs.installBySlug']);

const questionFor = (own: readonly ReplacedOwnRecipe[]): AiAutomationRecordStartsWarning => {
  if (own.length === 1) {
    const [{ name, pack_name }] = own as readonly [ReplacedOwnRecipe];
    return {
      title: `Replace your recipe “${name}”?`,
      intro: `${pack_name} has a recipe with the same ID. It will run in place of yours, also where you scheduled or automated it.`,
      blocks: [],
      ask_first_note: 'Recued keeps yours, and puts it back if you remove the pack. '
        + 'To use both, cancel and first save a copy of yours under another ID in the Kitchen.',
    };
  }
  return {
    title: `Replace ${own.length} of your recipes?`,
    intro: 'This install has recipes with the same IDs. They will run in place of yours, also where you scheduled or automated them.',
    blocks: [...new Set(own.map(({ pack_name }) => pack_name))].map((head, at) => ({
      key: String(at),
      head,
      lines: own.filter(({ pack_name }) => pack_name === head).map(({ recipe_id, name }) => ({ key: recipe_id, text: name })),
    })),
    ask_first_note: 'Recued keeps yours, and puts them back if you remove the pack. '
      + 'To use both, cancel and first save copies of yours under other IDs in the Kitchen.',
  };
};

interface OwnRecipe { readonly name: string; readonly copy_name: string }

const updateQuestionFor = ({ name, copy_name }: OwnRecipe): AiAutomationRecordStartsWarning => ({
  title: `Replace your version of “${name}”?`,
  intro: 'The marketplace\'s version will run in place of yours, also where you scheduled or automated it.',
  blocks: [],
  ask_first_note: `Keep both saves yours as a separate recipe, “${copy_name}”, without your schedules, automations and settings. `
    + 'Replace doesn\'t keep yours.',
});

const cancelled = (method: string): RpcError => new RpcError('aborted', 'Nothing was changed.', undefined, method);

/** The connection, with the question in front of an install that would replace the owner's own recipes. */
export const withOwnRecipeQuestion = <C extends { readonly call: unknown }>(
  conn: C,
  docOf: () => Document | undefined,
  open: typeof openRecordStartsWarning = openRecordStartsWarning,
): C => {
  const call = conn.call as (method: string, ...rest: unknown[]) => Promise<unknown>;
  const install = async (method: string, args: unknown, ...rest: unknown[]): Promise<unknown> => {
    const agreed: string[] = [];
    for (;;) {
      const request = agreed.length === 0 ? args : { ...(args as object), replace_own_recipes: [...agreed] };
      const answer = await call(method, request, ...rest);
      const own = (answer as { result?: BulkPackInstallResultLike | null } | null | undefined)?.result?.failure?.own_recipes ?? [];
      const doc = docOf();
      if (own.length === 0 || doc === undefined) return answer;
      if (!await open(doc, questionFor(own), async () => undefined, 'Replace')) throw cancelled(method);
      agreed.push(...own.map(({ recipe_id }) => recipe_id));
    }
  };
  const update = async (method: string, args: unknown, ...rest: unknown[]): Promise<unknown> => {
    const answer = await call(method, args, ...rest);
    const own = (answer as { result?: { failure?: { own_recipe?: OwnRecipe } } } | undefined)?.result?.failure?.own_recipe;
    const doc = docOf();
    if (own === undefined || doc === undefined) return answer;
    let own_recipe: 'copy' | 'replace' = 'copy';
    const goOn = await open(doc, updateQuestionFor(own), async () => undefined, 'Keep both',
      { words: 'Replace', chosen: () => { own_recipe = 'replace'; } });
    if (!goOn) throw cancelled(method);
    return call(method, { ...(args as object), own_recipe }, ...rest);
  };
  const routed = (method: string, ...rest: unknown[]): Promise<unknown> => {
    if (INSTALLS.has(method)) return install(method, rest[0], ...rest.slice(1));
    return method === 'recipe.installBySlug' ? update(method, rest[0], ...rest.slice(1)) : call(method, ...rest);
  };
  return { ...conn, call: routed as C['call'] };
};
