/** D-417 — the virus check an automation may ask for before it sends a file (`core.storage.file.scan`).
 *
 *  Off until the owner turns it on in the automation. Their ruling, 2026-12-22: "make that attachment check or scan
 *  optional if user is confident recued has no points to block, but for those wanted more security, they can have that
 *  check in the automation". So nothing here stops a file by itself, whatever a scan said of it.
 *
 *  ⛔ IT SCANS, IT DOES NOT WAIT FOR A SCAN. The scan packs check a file when it arrives, which is the moment an
 *  automation on that file starts too, so a check that read the mark they leave would find none yet. They also never
 *  see the copy an email carries of a connected folder's file: it starts no automation. So a file no scan has checked
 *  is scanned here, by the very recipe its arrival would have started.
 *
 *  A scan is whichever recipe installed here starts on a received file and only scans it: every step reads, but the one
 *  that writes its verdict (`core.storage.file.set-scan-status`). Recued's ClamAV and Windows Defender packs, or another
 *  publisher's.
 *
 *  ⛔⛔ IT RUNS AS THE OWNER'S OWN CHECK (as `owner-check-recipe.ts` runs one), NOT AS THE FILE'S ARRIVAL. The scan packs
 *  start a program on the server, which no run an event started may do, the owner's switch for it on or off (D-182
 *  §7.2, `cliPrincipalFromExecutionSource`): run as an arrival, every scan was refused and no file ever passed (driven
 *  on a real server, 2026-12-22; a test's scan that starts no program passed). The owner's own run asks before nothing,
 *  so a recipe that does more than scan is no scan here. The program's own switch still decides. */

import {
  kernelOpDelivers, kernelOpForBackingSlug, kernelOpIsWatcher, kernelOpRiskTier, type IngredientManifest, type RecipeDefinition,
} from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';
import { lowerOpStepRecipe, type PackOpResolution } from '@recued/recipes';
import { eventPath, matchesPattern, type WarehouseEvent } from '@recued/warehouse-events';

import { arrivalFileShapesOf } from './arrival-file-key.js';
import type { DataFileRecord, FileScanStatus, InboundFileCollection } from './collections/file/inbound-file-collection.js';
import { handleExecute, type ExecuteHandlerDeps } from './execute-handler.js';
import { buildPackOpResolution } from './pack-inventory.js';
import { triggerEventContext } from './triggers/event-context.js';

/** The reason when no scan is installed. It holds for every file, so the automation stops and says so. */
export const NO_VIRUS_SCAN_REASON =
  'This checks files for viruses first, and no virus scan is installed on this server. Install ClamAV Scan or Windows '
  + 'Defender Scan from the marketplace, or turn the check off.';

export interface VirusScanFile {
  readonly filename: string;
  /** What the last scan said of it. */
  readonly verdict: FileScanStatus;
}

export interface VirusScanDeps {
  /** A stored file as it stands now; null when the server holds none by that id. */
  readonly fileOf: (file_id: string) => VirusScanFile | null;
  /** The scan recipes installed here. */
  readonly scans: () => readonly string[];
  /** Run one of them on one file. Null when it finished, else why it did not. */
  readonly run: (recipe_id: string, file_id: string) => Promise<string | null>;
}

const refuse = (file_id: string, reason: string): IngredientError =>
  new IngredientError('FILE_UNAVAILABLE', reason, { file_id });

const decided = (verdict: FileScanStatus | undefined): verdict is 'clean' | 'flagged' =>
  verdict === 'clean' || verdict === 'flagged';

/** `core.storage.file.scan`: resolves when every file is clean. */
export const checkFilesForViruses = async (
  deps: VirusScanDeps,
  input: { readonly file_ids: readonly string[] },
): Promise<{ clean: true; files: number }> => {
  for (const file_id of input.file_ids) {
    const file = deps.fileOf(file_id);
    if (file === null) {
      throw refuse(file_id, 'This file is not among your saved files now, so it could not be checked for viruses.');
    }
    let verdict: FileScanStatus | undefined = file.verdict;
    let trouble: string | null = null;
    if (!decided(verdict)) {
      const scans = deps.scans();
      if (scans.length === 0) throw new IngredientError('NOT_CONFIGURED', NO_VIRUS_SCAN_REASON, { file_id });
      for (const recipe_id of scans) {
        trouble = await deps.run(recipe_id, file_id);
        verdict = deps.fileOf(file_id)?.verdict;
        if (decided(verdict)) break;
      }
    }
    if (verdict === 'flagged') {
      throw refuse(file_id, `A virus scan flagged ${file.filename}, so nothing was done with it.`);
    }
    if (verdict !== 'clean') {
      throw refuse(file_id, `The virus scan could not check ${file.filename}, so nothing was done with it${trouble === null ? '.' : `: ${trouble}`}`);
    }
  }
  return { clean: true, files: input.file_ids.length };
};

const RECEIVED_FILE_ARRIVED = eventPath('file', 'received', 'file', 'created');
const WRITE_VERDICT = 'core.storage.file.set-scan-status';

/** What a recipe's steps call, as a run reads it. */
export interface VirusScanOps {
  readonly manifestOf: (ingredient: string) => IngredientManifest | null | undefined;
  /** The installed packs' catalogs, for a recipe still written with a pack's own operation. */
  readonly packs?: PackOpResolution;
}

/** What one step does: nothing outside the run or a read (`reads`), the verdict's write (`verdict`), or something else,
 *  a step that can't be told included. */
const stepDoes = (step: unknown, ops: VirusScanOps): 'reads' | 'verdict' | 'more' => {
  const { transform, guard, ingredient, input } = (step ?? {}) as Record<string, unknown>;
  if (ingredient === undefined) return typeof transform === 'string' || guard !== undefined ? 'reads' : 'more';
  if (typeof ingredient !== 'string') return 'more';
  const kernel = kernelOpForBackingSlug(ingredient);
  if (kernel === WRITE_VERDICT) return 'verdict';
  if (kernel !== undefined) {
    return kernelOpRiskTier(kernel) === 'read' && !kernelOpDelivers(kernel) && !kernelOpIsWatcher(kernel) ? 'reads' : 'more';
  }
  const manifest = ops.manifestOf(ingredient);
  const operation = (input as { operation?: unknown } | null | undefined)?.operation;
  const risk = manifest?.operations === undefined ? manifest?.risk_tier
    : typeof operation === 'string' ? manifest.operations[operation]?.risk_tier : undefined;
  return risk === 'read' ? 'reads' : 'more';
};

/** Whether a recipe only scans: it writes a verdict, and does nothing else but read. */
const onlyScans = (authored: RecipeDefinition, ops: VirusScanOps): boolean => {
  let recipe: RecipeDefinition;
  try {
    recipe = lowerOpStepRecipe(authored, ops.packs ?? new Map());
  } catch {
    return false; // An operation of a pack that is not installed.
  }
  const does = [...(recipe.trigger_steps ?? []), ...(recipe.prefetch_steps ?? []), ...(recipe.steps ?? [])]
    .map((step) => stepDoes(step, ops));
  return does.includes('verdict') && !does.includes('more');
};

/** The recipes that scan a file as it arrives, of those given. */
export const virusScansAmong = (recipes: Iterable<RecipeDefinition>, ops: VirusScanOps): string[] =>
  [...recipes].filter((recipe) =>
    (recipe.event_triggers ?? []).some(({ event }) => event !== undefined && matchesPattern(event, RECEIVED_FILE_ARRIVED))
    && onlyScans(recipe, ops)).map(({ recipe_id }) => recipe_id);

/** Run a scan recipe on one received file, handed to it as the file's arrival hands it. */
const runVirusScan = async (deps: ExecuteHandlerDeps, recipe_id: string, file: DataFileRecord): Promise<string | null> => {
  const event: WarehouseEvent = {
    platform: 'file', slug: 'received', entity_type: 'file', event_kind: 'created',
    record_id: file.record_id, at: Date.now(), record: { ...file.hot_fields, ...arrivalFileShapesOf({ ...file.hot_fields }) },
  };
  try {
    const response = await handleExecute(deps, {
      recipe_id, config: {}, trigger_source: 'manual',
      execution_source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'virus-check' },
      context: triggerEventContext('virus-check', event),
    }, { fresh_reads: true });
    if (response.awaiting_approval === true) return 'the scan waits for your approval.';
    if (response.success === true) return null;
    const first = response.errors[0] as { message?: unknown } | undefined;
    return typeof first?.message === 'string' && first.message.length > 0 ? first.message : 'the scan did not finish.';
  } catch (error) {
    return error instanceof Error && error.message.length > 0 ? error.message : 'the scan did not start.';
  }
};

/** The check over a running server: its saved files, the recipes installed on it, and its own runs. */
export const virusScanDepsOf = (deps: ExecuteHandlerDeps, files: Pick<InboundFileCollection, 'get'>): VirusScanDeps => ({
  fileOf: (file_id) => {
    const file = files.get(file_id);
    return file === null ? null : { filename: file.hot_fields.filename, verdict: file.hot_fields.scan_status };
  },
  // Installed, so kept on this server: never one Recued only ships with.
  scans: () => {
    const manifestOf = (slug: string) => deps.executorConfig.manifests.get(slug);
    return virusScansAmong(deps.recipeStore.listStored().flatMap(({ recipe_id }) => deps.recipeStore.get(recipe_id) ?? []), {
      manifestOf,
      ...(deps.contractScan !== undefined ? { packs: buildPackOpResolution(() => deps.contractScan!('installed_pack', []), manifestOf) } : {}),
    });
  },
  run: async (recipe_id, file_id) => {
    const file = files.get(file_id);
    return file === null ? 'the file is gone.' : runVirusScan(deps, recipe_id, file);
  },
});
