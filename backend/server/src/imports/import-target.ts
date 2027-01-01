/** D-437 §4.2, §4.8 — the pack's operation an import names in `save`: as it is installed now, and whether whoever started the
 *  import may use it. Asked again before every batch, so an update or a switch turned off counts at once. */
import {
  isRecordsExecutionBinding, parseOpId, recordsPrincipalFromExecutionSource,
  type ExecutionSource, type IngredientManifest, type RecordsExecutionBinding, type RecordsPackRef, type ScanFn,
} from '@recued/contracts';
import { buildPackOpResolution } from '../pack-inventory.js';
import { recordsOperationAnswer } from '../records/reachability.js';
import type { RecordsStore } from '../records/store.js';

export interface SaveTarget {
  owner: RecordsPackRef;
  /** The pack, by the name its owner reads. */
  name: string;
  /** Its catalog, and the operation in it. */
  catalog: string;
  operation: string;
  binding: RecordsExecutionBinding;
  /** The kinds it can add, and those it can also change. */
  kinds: readonly string[];
  changes: ReadonlySet<string>;
}

export interface SaveTargetDeps {
  scan: ScanFn;
  manifestOf(slug: string): IngredientManifest | null;
  packName(owner: RecordsPackRef): string;
  records: Pick<RecordsStore, 'getNamespace'>;
}

export const saveTargetOf = (deps: SaveTargetDeps, op: string): SaveTarget | { refused: string } => {
  const parsed = parseOpId(op);
  if (parsed?.tier !== 'pack') return { refused: `'${op}' is not an action of a pack.` };
  const catalog = buildPackOpResolution(() => deps.scan('installed_pack', []), deps.manifestOf).get(parsed.pack_ref)?.catalog_slug;
  const manifest = catalog === undefined ? null : deps.manifestOf(catalog);
  if (catalog === undefined || manifest === null) return { refused: `The pack that saves these records is not installed (${parsed.pack_ref}).` };
  const binding = manifest.surfaces?.records?.executes[parsed.operation];
  if (!isRecordsExecutionBinding(binding) || binding.action !== 'batch') return { refused: `'${op}' does not save several records at once.` };
  const kindsWith = (action: 'create' | 'update'): string[] => (binding.allow ?? []).filter((one) => one.action === action).map(({ entity }) => entity);
  return { owner: binding.owner, name: deps.packName(binding.owner), catalog, operation: parsed.operation, binding,
    kinds: kindsWith('create'), changes: new Set(kindsWith('update')) };
};

/** Undefined when whoever this is may save with it now. `for_now`: the pack is being updated, and that passes. */
export const saveRefusal = (deps: SaveTargetDeps, target: SaveTarget, source: ExecutionSource): { said: string; for_now: boolean } | undefined => {
  if (deps.records.getNamespace(target.owner)?.state.state !== 'ready') return { said: `${target.name} is being updated.`, for_now: true };
  const answer = recordsOperationAnswer({ records: deps.records, manifest: deps.manifestOf, scan: deps.scan },
    recordsPrincipalFromExecutionSource(source), target.catalog, target.operation, target.binding);
  if (answer === true) return undefined;
  return { for_now: false, said: answer === 'switched_off'
    ? `Saving several records at once is switched off for ${target.name}. Turn it on in the pack's settings, under Access.`
    : `Saving into ${target.name} is not allowed here.` };
};
