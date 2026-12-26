/** The same namespace and installed operation-group gate serves preparation
 * and actual catalog dispatch. Owner review never creates pack reachability. */
import {
  OWNER_CONTRACT_ID, isRecordsExecutionBinding, opGrantEntry,
  type IngredientManifest, type RecipeDefinition, type RecordsExecutionBinding, type ScanFn,
} from '@recued/contracts';
import type { RecordsStore } from './store.js';

interface RecordsReachabilityDeps {
  records: Pick<RecordsStore, 'getNamespace'>;
  manifest(slug: string): IngredientManifest | null | undefined;
  scan?: ScanFn;
}

/** The groups of actions the Access level chosen at the install lets a pack use on its own records. */
const groupsAtInstall = (scan: ScanFn, ingredientId: string): ReadonlySet<string | undefined> =>
  new Set(scan('grant', [ingredientId, ingredientId, ingredientId])
    .filter(row => row.segments.length === 4 && row.segments[0] === ingredientId
      && row.segments[1] === ingredientId && row.segments[2] === ingredientId && row.value.allowed === true)
    .map(row => row.segments[3]));

const leftOnAtInstall = (manifest: IngredientManifest, operationId: string, granted: ReadonlySet<string | undefined>): boolean =>
  (manifest.operations?.[operationId]?.groups ?? []).some(groupId =>
    manifest.operation_groups?.[groupId]?.operations.includes(operationId) === true && granted.has(groupId));

/** The owner's own switch for a pack's action, on its Access tab under "Self (you)": on. Nothing but the owner writes
 *  one (a start and an install leave no such row for a pack's action), and deleting the pack drops it. */
const ownerSwitchedOn = (scan: ScanFn, operation: string): boolean =>
  scan('contract_grant', [OWNER_CONTRACT_ID, opGrantEntry(operation)])
    .some(row => row.segments.length === 2 && row.value.granted === true);

/** Whether a run may use a pack's action on its own records. `'switched_off'` refuses as `false` does and says why: only
 *  the Access level chosen at the install leaves it out, and the run is the owner's, whose own switch turns it on.
 *
 *  2026-12-24 — until then that switch decided nothing here. The Access tab showed all of a pack's actions on, a pack
 *  installed at Read refused the owner's first run, and no switch in the app changed it. ⛔ Only for the owner: what an
 *  app or a public form may do stays inside the level, whatever its own switch says. */
export const recordsOperationAnswer = (deps: RecordsReachabilityDeps, principal: string | null, ingredientId: string,
  operationId: string, binding: RecordsExecutionBinding): boolean | 'switched_off' => {
  if (principal === null) return false;
  const namespace = deps.records.getNamespace(binding.owner);
  if (!(namespace?.state.state === 'ready'
    && namespace.state.version === binding.pack_version
    && namespace.state.storage_schema_hash === binding.storage_schema_hash
    && namespace.state.declaration_hash === binding.declaration_hash)) return false;
  const manifest = deps.manifest(ingredientId);
  const operation = manifest?.operations?.[operationId];
  if (!manifest?.surfaces?.records || (operation?.groups ?? []).length === 0 || !deps.scan) return false;
  if (leftOnAtInstall(manifest, operationId, groupsAtInstall(deps.scan, ingredientId))) return true;
  if (principal !== OWNER_CONTRACT_ID || operation === undefined) return false;
  return ownerSwitchedOn(deps.scan, operation.operation_id) || 'switched_off';
};

/** The same as a yes or no, for a caller that only needs to know whether it may. */
export const recordsOperationReachable = (...of: Parameters<typeof recordsOperationAnswer>): boolean =>
  recordsOperationAnswer(...of) === true;

/** The actions of a pack on its own records, by their key, that the Access level chosen at the install leaves off: what
 *  the owner's switches show off until the owner turns one on. Empty for any other pack. */
export const recordsActionsOffAtInstall = (scan: ScanFn, manifest: IngredientManifest): ReadonlySet<string> => {
  if (!manifest.surfaces?.records) return new Set();
  const granted = groupsAtInstall(scan, manifest.slug);
  return new Set(Object.keys(manifest.operations ?? {}).filter(key =>
    manifest.surfaces?.records?.executes?.[key] !== undefined && !leftOnAtInstall(manifest, key, granted)));
};

/** The owner's switches, off too, for the other actions a run's steps use on the same pack's records. The run stopped at
 *  the first, and would stop at the next one after "Turn it on". `leftOut`: the steps its settings leave out. */
export const ownerSwitchesOffInRun = (deps: RecordsReachabilityDeps, recipe: RecipeDefinition, leftOut: ReadonlySet<string>,
  ingredientId: string, stoppedAt: string): string[] => {
  const manifest = deps.manifest(ingredientId);
  const off: string[] = [];
  for (const step of [...(recipe.prefetch_steps ?? []), ...(recipe.steps ?? []), ...(recipe.trigger_steps ?? [])]) {
    const { id, ingredient, input } = step as { id?: unknown; ingredient?: unknown; input?: { operation?: unknown } };
    const key = input?.operation;
    if (ingredient !== ingredientId || typeof key !== 'string' || key === stoppedAt || leftOut.has(String(id))) continue;
    const binding = manifest?.surfaces?.records?.executes?.[key];
    const operation = manifest?.operations?.[key];
    if (operation !== undefined && isRecordsExecutionBinding(binding)
      && recordsOperationAnswer(deps, OWNER_CONTRACT_ID, ingredientId, key, binding) === 'switched_off') {
      off.push(opGrantEntry(operation.operation_id));
    }
  }
  return [...new Set(off)];
};
