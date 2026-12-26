/** The webclient's run dialog: the shared `RunModal.wireRunModal`, told how to
 *  turn a refused run into a next step (D-321 P2).
 *
 *  ── Why a wrapper ────────────────────────────────────────────────────
 *  Seven places open the dialog (the packs route, the recipes route, the chat
 *  run palette, automation, data and two reception lenses). The pack install
 *  offer reached the pack app view and a recipe's page, and none of them, so a
 *  run refused for a missing pack or connection ended in the dialog on a bare
 *  sentence. Each of them opens it through here, and
 *  `src/__tests__/d-321-run-modal-next-step.test.ts` fails on a direct call, so a
 *  new one gets the next step without being told.
 *
 *  ── What it offers ───────────────────────────────────────────────────
 *  The same as the pages do: a missing pack links to its page to install it
 *  (`pack-install-offer.ts`), a connection not set up links to its form
 *  (`connection-setup-offer.ts`), and a run that stopped on a step offers what
 *  the step needed (`run-needs-offer.ts`). Each says what it says on those
 *  pages, so the owner reads one sentence for one problem wherever the run was
 *  started. */

import {
  CLI_REACHABILITY_OWNER_PRINCIPAL,
  type PacksToolStatusResult,
  type RunProgramNeed,
  type ServerExecuteResponse,
  type ServerRecipeListEntry,
} from '@recued/contracts';
import { RunModal } from '@recued/ui-shared';

import { recipePackRefs, type PackProvenanceRecipe } from '../recipes/recipe-pack-provenance.js';
import { programDisplayName, programStopsRuns } from '../settings/pack-programs-controls.js';

import {
  connectionSetupFromError,
  connectionSetupLead,
  connectionSetupLink,
} from './connection-setup-offer.js';
import {
  missingPacksFromError,
  packInstallOfferHref,
  packInstallOfferLead,
  packInstallOfferName,
} from './pack-install-offer.js';
import {
  programNeedStep,
  programNeedsFromError,
  runNeedsNextStep,
  runNeedsStep,
  type BrowserMove,
  type ProgramSwitchSet,
} from './run-needs-offer.js';

/** A refused run's next step, or null when the error has none. */
export const runModalNextStep = (err: unknown): RunModal.RunModalNextStep | null => {
  const packs = missingPacksFromError(err);
  if (packs !== null) {
    return {
      lead: packInstallOfferLead(packs),
      links: packs.map((ref) => ({ text: `Get ${packInstallOfferName(ref)}`, href: packInstallOfferHref(ref) })),
    };
  }
  // D-346 A — refused before it started: a program a step launches is gone.
  const programs = programNeedsFromError(err);
  if (programs !== null) return runNeedsStep(programs);
  const need = connectionSetupFromError(err);
  if (need !== null) return { lead: connectionSetupLead(need), links: [connectionSetupLink(need)] };
  return null;
};

/** D-321 C2 — `packs.tool_status` for one pack. */
export type RunModalToolStatusRead = (args: { pack_slug: string }) => Promise<PacksToolStatusResult>;

let toolStatusRead: RunModalToolStatusRead | null = null;

/** D-321 C2 — how every run dialog reads a recipe's programs before a run. Set
 *  once by the webclient's composition (`webclient-bootstrap.ts`), so the seven
 *  places that open the dialog need no caller of their own; null turns it off. */
export const setRunModalToolStatus = (read: RunModalToolStatusRead | null): void => {
  toolStatusRead = read;
};

let programSwitchSet: ProgramSwitchSet | null = null;

/** D-346 follow-up — what the dialog reads to say, before a run, that a program the recipe
 *  runs is switched off for the owner: every installed program's actions
 *  (`cli.reachability.universe`) and the switches set (`cli.reachability.list`). */
export interface RunModalProgramSwitchReads {
  readonly universe: () => Promise<{
    readonly tools: ReadonlyArray<{ readonly operations: ReadonlyArray<{ readonly catalog_slug: string; readonly operation_id: string }> }>;
  }>;
  /** The recipe whole, as a run by its id runs it, and the steps these settings leave out
   *  (`recipe.get` with the form's settings; an older server says none). A `recipe.list` row
   *  carries no steps, and the steps are what name the program's actions (live, 2026-11-08: the
   *  dialog opened from a list row said nothing before the run for that reason). Absent ⇒ only a
   *  recipe that carries its steps is checked. */
  readonly recipe?: (recipe_id: string, config: Readonly<Record<string, unknown>>) => Promise<{
    readonly recipe?: unknown;
    readonly steps_left_out?: readonly string[];
  }>;
  readonly list: () => Promise<{
    readonly rows: ReadonlyArray<{ readonly principal: string; readonly ingredient_id: string; readonly operation_id: string; readonly allowed: boolean }>;
  }>;
}

let programSwitchReads: RunModalProgramSwitchReads | null = null;

/** Set once by the webclient's composition, beside `setRunModalProgramSwitch`; null leaves
 *  the dialog saying, before a run, only what is missing. */
export const setRunModalProgramSwitchReads = (reads: RunModalProgramSwitchReads | null): void => {
  programSwitchReads = reads;
};

interface StepAction { readonly pack?: string; readonly catalog?: string; readonly key: string;
  /** In a loop, which goes on past an item it could not do. */
  readonly loop?: true }

/** The pack actions a recipe's steps name in the op form (`<publisher>.<pack>.<key>`, a key
 *  may hold dots), and the catalog actions it names directly (`ingredient` + its
 *  `input.operation`). */
export const recipeStepActions = (
  recipe: unknown,
  /** Which of the steps, by id: every one without it. */
  of: (id: unknown) => boolean = () => true,
): StepAction[] => {
  const out: StepAction[] = [];
  const r = recipe as Record<string, unknown> | null;
  if (r === null || typeof r !== 'object') return out;
  for (const list of [r.prefetch_steps, r.steps, r.trigger_steps]) {
    for (const step of Array.isArray(list) ? list : []) {
      if (step === null || typeof step !== 'object' || !of((step as { id?: unknown }).id)) continue;
      const { op, ingredient, input, foreach } = step as { op?: unknown; ingredient?: unknown; input?: { operation?: unknown }; foreach?: unknown };
      const loop = foreach === undefined ? {} : { loop: true as const };
      if (typeof op === 'string') {
        const parts = op.split('.');
        if (parts.length >= 3) out.push({ pack: parts[1]!, key: parts.slice(2).join('.'), ...loop });
      } else if (typeof ingredient === 'string' && typeof input?.operation === 'string') {
        out.push({ catalog: ingredient, key: input.operation, ...loop });
      }
    }
  }
  return out;
};

/** D-346 follow-up (2026-11-08) — how every run dialog turns on a program switched off
 *  for the owner ("Turn it on"). Set once by the webclient's composition, like
 *  `setRunModalToolStatus`; null leaves the dialog linking to the pack instead. */
export const setRunModalProgramSwitch = (set: ProgramSwitchSet | null): void => {
  programSwitchSet = set;
};

let browserMove: BrowserMove | null = null;

/** D-402 slice H3c (ruling 14) — how every run dialog moves a dish's settings off a browser no longer
 *  paired, or not connected, to the only other one connected ("Use “Work” instead", `dishes.use_browser`).
 *  Set once by the webclient's composition; null turns it off. */
export const setRunModalBrowserMove = (move: BrowserMove | null): void => {
  browserMove = move;
};

/** What a setting that names one of the owner's own things is chosen from: their mailboxes and calendars, projects, files
 *  and a pack's records. A run window without one asks for an id in a text box. */
export type RunModalLists = Pick<RunModal.WireRunModalOptions, 'mailboxes' | 'projects' | 'fileRefSearch' | 'recordRefSearch'>;

let runModalLists: ((recipe: ServerRecipeListEntry) => RunModalLists) | null = null;

/** How every run dialog offers them (2026-12-25). Set once by the webclient's composition, like `setRunModalToolStatus`:
 *  each place that opens the dialog had to pass them on, and the one on a form's answer passed none. A host's own win;
 *  null turns it off. */
export const setRunModalLists = (lists: ((recipe: ServerRecipeListEntry) => RunModalLists) | null): void => {
  runModalLists = lists;
};

const PROGRAM_PROBLEM: Readonly<Record<string, RunProgramNeed['problem']>> = {
  missing: 'not_found',
  broken: 'broken',
  untested: 'untested_version',
  unreadable: 'untested_version',
};

/** D-321 C2 — a program the recipe's packs run that would stop it, said before
 *  the run: missing, failing to start, or at a version its pack refuses (one under
 *  Warn runs, so it is not said). Null when every one is ready or nothing can be
 *  read.
 *
 *  2026-12-24 — for the settings the form shows. A recipe that works with one of several
 *  programs passes over the others, and the note read its first four packs: with OpenCode
 *  chosen it named two coding tools the run would not use, turned their actions on, and never
 *  named OpenCode, so the run stopped there. The server now says which steps the settings
 *  leave out, and what only those use is left out here too. */
export const programsBeforeRun = async (
  recipe: Pick<ServerRecipeListEntry, 'recipe'>,
  read: RunModalToolStatusRead,
  /** D-346 follow-up — with these, a program switched off for the owner is said too, and
   *  turned on from the dialog ("Turn it on"). */
  switches?: { readonly reads: RunModalProgramSwitchReads; readonly set?: ProgramSwitchSet },
  config: Readonly<Record<string, unknown>> = {},
): Promise<RunModal.RunModalNextStep | null> => {
  const named = [...new Set(recipePackRefs(recipe.recipe as PackProvenanceRecipe).map((ref) => ref.pack))];
  if (named.length === 0) return null;
  const run = switches === undefined ? null : await actionsOfRun(recipe.recipe, config, switches.reads);
  // A server that does not say what the settings leave out: the first four packs, as before it did.
  const packs = run?.unused === undefined ? named.slice(0, 4) : named;
  const results = await Promise.all(packs.map((pack_slug) => read({ pack_slug }).catch(() => null)));
  const entries = results.flatMap((result) => result?.packs ?? [])
    .map((entry) => ({ ...entry, tools: entry.tools.filter((tool) => run?.unused?.(entry.slug, tool.catalog) !== true) }));
  const steps = entries.flatMap((entry) => entry.tools
    .filter(programStopsRuns)
    .map((tool) => programNeedStep({
      problem: PROGRAM_PROBLEM[tool.state] ?? 'not_found',
      tool: programDisplayName(tool.binary),
      pack_slug: entry.slug,
    })));
  const off = switches === undefined || run === null ? [] : await switchedOffActions(run.actions, entries, switches.reads);
  if (steps.length === 0 && off.length === 0) return null;
  const links = new Map(steps.flatMap((step) => (step.link === null ? [] : [[step.link.href, step.link] as const])));
  const leads = [
    ...new Set(steps.map((step) => step.lead)),
    ...new Set(off.map(({ program }) => `${program} is switched off for you, so ${
      off.some((action) => action.program === program && action.stops) ? 'a run would stop there' : 'what needs it would not run'}.`)),
  ];
  const turnOn = switches?.set;
  return {
    lead: leads.join(' '),
    links: [...links.values()],
    ...(turnOn !== undefined && off.length > 0
      ? {
          action: {
            text: off.length === 1 ? 'Turn it on' : 'Turn them on',
            run: async () => {
              for (const action of off) await turnOn({ ingredient_id: action.catalog, operation_id: action.key });
            },
            // Said in place of what was off, so it names what is on.
            done: `${[...new Set(off.map((action) => action.program))].join(', ')} ${
              new Set(off.map((action) => action.program)).size === 1 ? 'is' : 'are'} on now.`,
          },
        }
      : {}),
  };
};

/** What a run with these settings can use: its steps' actions, and, when the server says which
 *  steps the settings leave out, whether a program is used by those alone. Null when the recipe
 *  cannot be read. */
const actionsOfRun = async (
  recipe: unknown,
  config: Readonly<Record<string, unknown>>,
  reads: RunModalProgramSwitchReads,
): Promise<{
  readonly actions: readonly StepAction[];
  readonly unused?: (pack: string, catalog: string) => boolean;
} | null> => {
  const r = recipe as { steps?: unknown; prefetch_steps?: unknown; recipe_id?: unknown } | null;
  if (r === null || typeof r !== 'object') return { actions: [] };
  const held = Array.isArray(r.steps) || Array.isArray(r.prefetch_steps) ? { actions: recipeStepActions(recipe) } : null;
  if (reads.recipe === undefined || typeof r.recipe_id !== 'string') return held ?? { actions: [] };
  try {
    const { recipe: whole, steps_left_out } = await reads.recipe(r.recipe_id, config);
    if (steps_left_out === undefined) return held ?? { actions: recipeStepActions(whole) };
    const leftOut = new Set<unknown>(steps_left_out);
    const actions = recipeStepActions(whole, (id) => !leftOut.has(id));
    const only = recipeStepActions(whole, (id) => leftOut.has(id));
    const uses = (list: readonly StepAction[], pack: string, catalog: string): boolean =>
      list.some((action) => action.catalog === catalog || action.pack === pack);
    return { actions, unused: (pack, catalog) => uses(only, pack, catalog) && !uses(actions, pack, catalog) };
  } catch {
    return held;
  }
};

/** The recipe's program actions switched off for the owner: each action a step names, on a
 *  program of the recipe's packs, with no switch set on for the owner. `stops`: a step outside a
 *  loop uses it, so the run ends there. Nothing when either read fails: the run then says it, as
 *  before. */
const switchedOffActions = async (
  actions: readonly StepAction[],
  entries: PacksToolStatusResult['packs'],
  reads: RunModalProgramSwitchReads,
): Promise<Array<{ catalog: string; key: string; program: string; stops: boolean }>> => {
  let universe: Awaited<ReturnType<RunModalProgramSwitchReads['universe']>>;
  let list: Awaited<ReturnType<RunModalProgramSwitchReads['list']>>;
  try {
    [universe, list] = await Promise.all([reads.universe(), reads.list()]);
  } catch {
    return [];
  }
  const actionsOf = new Map<string, Set<string>>();
  for (const tool of universe.tools) {
    for (const op of tool.operations) {
      if (!actionsOf.has(op.catalog_slug)) actionsOf.set(op.catalog_slug, new Set());
      actionsOf.get(op.catalog_slug)!.add(op.operation_id);
    }
  }
  const on = new Set(list.rows
    .filter((row) => row.principal === CLI_REACHABILITY_OWNER_PRINCIPAL && row.allowed)
    .map((row) => `${row.ingredient_id}\u0000${row.operation_id}`));
  const programOf = new Map(entries.flatMap((entry) => entry.tools.map((tool) => [tool.catalog, { pack: entry.slug, program: programDisplayName(tool.binary) }] as const)));
  const out = new Map<string, { catalog: string; key: string; program: string; stops: boolean }>();
  for (const action of actions) {
    const catalogs = action.catalog !== undefined
      ? [action.catalog]
      : [...programOf.entries()].filter(([, owner]) => owner.pack === action.pack).map(([catalog]) => catalog);
    for (const catalog of catalogs) {
      const owner = programOf.get(catalog);
      if (owner === undefined || actionsOf.get(catalog)?.has(action.key) !== true) continue;
      const id = `${catalog}\u0000${action.key}`;
      if (on.has(id)) continue;
      out.set(id, { catalog, key: action.key, program: owner.program, stops: action.loop !== true || out.get(id)?.stops === true });
    }
  }
  return [...out.values()];
};

/** "Turn it on" under a run (2026-12-24). The run names the action it reached, and its steps can use more of the same
 *  program (a coding tool writes the commit message after its work). Those the run's settings use are turned on with it,
 *  as the notice above Run turns them on, or the next run would stop at the next one. ⛔ Never another program's: the
 *  sentence does not name it. What the run does in a pack's own records comes whole (`entry_keys`). */
export const turnOnForRun = (
  recipe: Pick<ServerRecipeListEntry, 'recipe'>,
  result: ServerExecuteResponse,
  config: Readonly<Record<string, unknown>>,
  set: ProgramSwitchSet,
  read: RunModalToolStatusRead,
  reads: RunModalProgramSwitchReads,
): ProgramSwitchSet => async (need) => {
  await set(need);
  if (need.entry_keys !== undefined) return;
  const pack_slug = result.run_needs?.flatMap((one) =>
    (one.kind === 'switch' && one.ingredient_id === need.ingredient_id ? one.pack_slug ?? [] : []))[0];
  if (pack_slug === undefined) return;
  let more: Awaited<ReturnType<typeof switchedOffActions>> = [];
  try {
    const [run, status] = await Promise.all([actionsOfRun(recipe.recipe, config, reads), read({ pack_slug })]);
    more = await switchedOffActions(run?.actions ?? [], status.packs, reads);
  } catch {
    // What else it uses cannot be read: the next run says it.
  }
  for (const { catalog, key } of more) {
    if (catalog === need.ingredient_id) await set({ ingredient_id: catalog, operation_id: key });
  }
};

/** Open the run dialog. A host's own `nextStepFor` / `nextStepForResult` /
 *  `beforeRun` wins. A run that returned errors, or went on past items that failed,
 *  offers what they needed (`run-needs-offer.ts`), and a program that would stop it is
 *  said before it. */
export const wireRunModal = (opts: RunModal.WireRunModalOptions): RunModal.RunModalHandle => {
  const read = toolStatusRead;
  const turnOn = programSwitchSet;
  const switchReads = programSwitchReads;
  const move = browserMove;
  // A host that has no list of its own may say so with `undefined`: that takes the owner's too.
  const given = Object.fromEntries(Object.entries(opts).filter(([, value]) => value !== undefined)) as unknown as RunModal.WireRunModalOptions;
  return RunModal.wireRunModal({
    ...runModalLists?.(opts.recipe),
    nextStepFor: runModalNextStep,
    nextStepForResult: (result, config) => runNeedsNextStep(result, turnOn === null || read === null || switchReads === null
      ? turnOn ?? undefined
      : turnOnForRun(opts.recipe, result, config, turnOn, read, switchReads), move ?? undefined),
    ...(read !== null
      ? {
          beforeRun: (config) => programsBeforeRun(opts.recipe, read, switchReads === null ? undefined : {
            reads: switchReads,
            ...(turnOn !== null ? { set: turnOn } : {}),
          }, config),
        }
      : {}),
    ...given,
  });
};
