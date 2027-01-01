/** D-437 §5 — the yes to an import, as a call of the pack's own operation that saves it: `{ import_id, review_id, on_changed }`
 *  in place of `ops`. So whatever holds for that operation holds here too: who may call it, whether it asks, its card, its entry
 *  in the history. */
import {
  importCounts, RecordsContractError, RpcError,
  type ApprovalValueLabels, type ExecutionSource, type ImportOnChanged, type RecordsExecutionBinding, type RecordsExecutionCall,
} from '@recued/contracts';
import type { Imports } from './import-service.js';

export interface ImportYes { import_id: string; review_id: string; on_changed: ImportOnChanged }

/** Undefined: it brings its own records, as a batch does. */
export const importYesOf = ({ action }: Pick<RecordsExecutionBinding, 'action'>, args: Record<string, unknown>): ImportYes | undefined => {
  const { import_id, review_id, on_changed, ...more } = args;
  if (action !== 'batch' || import_id === undefined || import_id === null) return undefined;
  const does = on_changed ?? 'keep';
  if (typeof import_id !== 'string' || typeof review_id !== 'string' || (does !== 'keep' && does !== 'take')
    || Object.values(more).some((value) => value !== undefined && value !== null)) {
    throw new RecordsContractError('records_invalid',
      'A batch takes ops, or the import_id and review_id of an import that waits for a yes, with on_changed "keep" or "take".');
  }
  return { import_id, review_id, on_changed: does };
};

/** The pack's operation, for an import: it begins to save, and goes on by itself. Undefined for any other call. */
export const saveImport = (imports: Partial<Pick<Imports, 'yes'>> | undefined, { binding, args }: RecordsExecutionCall, source: ExecutionSource | undefined):
{ import_id: string; phase: string; to_save: number } | undefined => {
  const said = importYesOf(binding, args);
  if (said === undefined) return undefined;
  if (imports?.yes === undefined || source === undefined) throw new RecordsContractError('records_not_ready', 'This server is not ready to save an import. Try again in a moment.');
  try {
    const { import_id, phase, to_save } = imports.yes(said, binding, source);
    return { import_id, phase, to_save };
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    // In the words of a refused batch, which is what called.
    throw new RecordsContractError(error.status === 404 ? 'records_not_found' : 'records_conflict', error.message);
  }
};

/** Where the yes itself is asked for ("Always ask"): the import by its name and its numbers, not by its ID. */
export const heldImportLabels = (imports: Partial<Pick<Imports, 'one'>> | undefined, calls: readonly unknown[], source: ExecutionSource | undefined): ApprovalValueLabels | undefined => {
  type Call = { import_id?: unknown; args?: { import_id?: unknown } } | null | undefined;
  const import_id = calls.map((call) => (call as Call)?.args?.import_id ?? (call as Call)?.import_id).find((id): id is string => typeof id === 'string');
  const one = import_id === undefined || source === undefined ? undefined : imports?.one?.(import_id, source);
  if (one === undefined) return undefined;
  const { review } = one, counts = review && importCounts([[review.new, 'new'], [review.changed, 'with other values than here'], [review.same, 'there already'], [review.refused, 'that cannot be saved']]);
  return { import_id: { [one.import_id]: counts ? `${one.recipe_name}: ${counts}` : one.recipe_name },
    on_changed: { keep: 'Stay as they are', take: 'Get the new values' } };
};
