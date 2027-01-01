/** D-437 §4.2, §4.6 — one part of an import: the recipe is run once, from a place in the vendor's list, and what came of it is
 *  told apart. ⛔ Which failure is which decides whether an import waits, tries again, begins again or stops, so nothing here is
 *  guessed from a message. */
import {
  ERROR_ATTRIBUTION, IMPORT_LIST_NAME_MAX, IMPORT_MAX_ID_BYTES, RpcError,
  type ContractSnapshot, type ExecutionSource, type ImportRecord, type ImportStart, type RecipeError, type RecipeErrorCode, type ResolvedImportPart,
} from '@recued/contracts';
import type { ApprovalResumeAuthorityDenyReason, ApprovalResumeAuthorityResolver } from '../approval-resume-authority.js';
import { isRunRefusedForNow } from '../pause-approval.js';
import type { ExecuteRequest, ExecuteResponse, ImportRunSettled, InternalExecuteOverrides } from '../types.js';

/** Who an import acts for: whoever started it. ⛔ Never a key itself, only what the server needs to ask whether it still holds. */
export interface ImportSource {
  execution_source: ExecutionSource;
  instance_id?: string;
  /** One of these the app's key must still be granted (`ApprovalResumeAuthorityInput.required_bearer_tool_names`). */
  tool_names: string[];
  entry_tool_name?: string;
}

type PartRecords = Array<Required<Pick<ImportRecord, 'id' | 'entity'>> & { body: string }>;
export type PartResult =
  | { kind: 'part'; records: PartRecords; next: string | null; total?: number; account?: string }
  /** One that an app hands in: `name` is its own for the list. */
  | { kind: 'handed_in'; records: PartRecords; name: string; last: boolean; total?: number; account?: string }
  /** The server is paused, restarting or locked: nothing ran, and nothing went wrong. */
  | { kind: 'not_now' }
  | { kind: 'limit'; said: string; wait_ms?: number; answer?: ExecuteResponse }
  /** The vendor, or Recued, no longer knows the place this part began at. */
  | { kind: 'place_lost'; said: string; for_good: boolean }
  /** Someone stopped this run where the owner sees what is running. */
  | { kind: 'by_hand'; said: string; answer: ExecuteResponse }
  /** `stop`: trying again does not help. `answer`: the run's own, when it is the run that failed. */
  | { kind: 'stop' | 'failed'; said: string; answer?: ExecuteResponse };

export interface PartDeps {
  execute(request: ExecuteRequest, internal: InternalExecuteOverrides): Promise<ExecuteResponse>;
  authority: Pick<ApprovalResumeAuthorityResolver, 'resolve'> | undefined;
  canRun(): boolean;
}

export const ONLY_THEIRS = 'Only the owner or one of their apps can start an import.';
/** Every other reason is that the key, or its contract, is no longer what it was. */
const WHY_NOT: Partial<Record<ApprovalResumeAuthorityDenyReason, string>> = {
  unsupported_source: ONLY_THEIRS,
  bearer_grant_revoked: 'The app that began it may no longer run this recipe.',
  contract_grant_revoked: 'The app that began it may no longer run this recipe.',
  contract_read_scope_changed: 'What the app that began it may read was changed.',
  authority_resolution_failed: 'Recued could not check that whoever began it still may.',
};

/** Whether whoever started it may still do so, with the contract as it is now. ⛔ The refusal is read on the recipe's page, so
 *  it is not the resolver's own, which names keys and contracts by their IDs. */
export const holdsOf = (deps: Pick<PartDeps, 'authority'>, source: ImportSource): { contract_snapshot?: ContractSnapshot } | { refused: string; for_now: boolean } => {
  const { execution_source } = source;
  const held = deps.authority?.resolve({ execution_source: structuredClone(execution_source),
    required_bearer_tool_names: source.tool_names, require_live_owner_credential: true })
    ?? (execution_source.channel === 'user' ? { admitted: true as const, contract_snapshot: undefined } : { admitted: false as const, reason: 'authority_resolution_failed' as const });
  if (held.admitted) return held.contract_snapshot !== undefined ? { contract_snapshot: held.contract_snapshot } : {};
  return { for_now: held.reason === 'authority_resolution_failed', refused: WHY_NOT[held.reason]
    ?? (execution_source.channel === 'user' ? 'The browser it was begun in is signed out.' : 'The access of the app that began it has ended.') };
};

const SIGN_IN_CODES: ReadonlySet<string> = new Set(['OAUTH_EXPIRED', 'OAUTH_REVOKED', 'TOKEN_REFRESH_FAILED', 'CONNECTION_AUTH_EXPIRED', 'ACCOUNT_MISMATCH']);

type Failure = Extract<PartResult, { kind: 'limit' | 'place_lost' | 'stop' | 'failed' }>;
const failureOf = (error: Pick<RecipeError, 'code' | 'message' | 'details'>, atPlace: boolean): Failure => {
  const { code, message: said } = error;
  const { status, refused, retry_after_ms: wait } = (error.details ?? {}) as { status?: unknown; refused?: unknown; retry_after_ms?: unknown };
  if (code === 'API_RATE_LIMITED') return { kind: 'limit', said, ...(typeof wait === 'number' ? { wait_ms: wait } : {}) };
  if (SIGN_IN_CODES.has(code)) return { kind: 'stop', said };
  if (atPlace && (code as string) === 'BAD_INPUT') return { kind: 'place_lost', said, for_good: true };
  // The vendor read this request and said no to it, and it had taken the ones before.
  if (atPlace && refused === true && typeof status === 'number') return { kind: 'place_lost', said, for_good: false };
  return { kind: (ERROR_ATTRIBUTION as Partial<Record<string, string>>)[code as RecipeErrorCode] === 'environment' ? 'failed' : 'stop', said };
};

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const show = (value: unknown): string => (JSON.stringify(value) ?? 'nothing').slice(0, 80);

/** ⛔ Strict: a record without an ID, or a list that is no list, is a mistake in the recipe that would lose records without a word. */
const recordsOf = (rows: unknown, kinds: readonly string[]): PartRecords | string => {
  if (!Array.isArray(rows)) return `The recipe's output.import.rows gave ${show(rows)}, not a list of records.`;
  const records: PartRecords = [];
  for (const [i, row] of rows.entries()) {
    const at = `Record ${i + 1} of this part`;
    if (!isRecord(row) || !isRecord(row.values)) return `${at} has no values: each needs an id and values.`;
    const id = typeof row.id === 'number' && Number.isSafeInteger(row.id) ? String(row.id) : row.id;
    if (typeof id !== 'string' || id.trim() === '' || Buffer.byteLength(id) > IMPORT_MAX_ID_BYTES) {
      return `${at} has the id ${show(row.id)}: it needs one made from the vendor's own ID, of at most ${IMPORT_MAX_ID_BYTES} bytes.`;
    }
    // A list that is only kept needs no kinds.
    const entity = row.entity ?? (kinds.length === 0 ? '' : kinds.length === 1 ? kinds[0] : undefined);
    if (typeof entity !== 'string' || (kinds.length > 0 && !kinds.includes(entity))) {
      return `${at} ${entity === undefined ? 'names no kind' : `is of the kind ${show(entity)}`}, and what saves them takes ${kinds.join(' and ')}.`;
    }
    records.push({ id, entity, body: JSON.stringify(row.values) });
  }
  return records;
};

/** Read the part that begins at `position`. `kinds`: what the pack's operation can save, one of them where a record names none. */
export const readPart = async (deps: PartDeps, input: {
  request: ImportStart; source: ImportSource; revisions?: Record<string, string>; position: string | null; kinds: readonly string[];
  settled?: (run: ImportRunSettled) => void;
}): Promise<PartResult> => {
  const held = holdsOf(deps, input.source);
  if ('refused' in held) return { kind: held.for_now ? 'failed' : 'stop', said: held.refused };
  let came: ResolvedImportPart | undefined;
  let answer: ExecuteResponse;
  try {
    answer = await deps.execute({
      ...input.request, trigger_source: 'manual', execution_source: input.source.execution_source, ...held,
      ...(input.source.instance_id !== undefined ? { instance_id: input.source.instance_id } : {}),
      ...(input.revisions !== undefined ? { connection_revisions: input.revisions } : {}),
    }, {
      // Read fresh, and no answer kept: a day's worth of every part would lie in the cache for nobody.
      fresh_reads: true,
      ...(input.source.entry_tool_name !== undefined ? { entry_tool_name: input.source.entry_tool_name } : {}),
      beforeRunStart: () => { if (!deps.canRun()) throw new RpcError('draining', 'The import goes on when the server is ready.', 503); },
      import_part: { ...(input.position !== null ? { position: input.position } : {}), settled: (run) => { input.settled?.(run); },
        sink: (part) => { came = part; } },
    });
  } catch (error) {
    if (isRunRefusedForNow(error)) return { kind: 'not_now' };
    if (error instanceof RpcError && error.code === 'connection_changed') {
      return { kind: 'stop', said: 'The connection it reads was signed in again, or changed.' };
    }
    throw error;
  }
  if (answer.run_terminated !== undefined) return { kind: 'by_hand', said: 'It was stopped by hand.', answer };
  const failure = answer.errors[0] as RecipeError | undefined;
  if (!answer.success) {
    const failed: Failure = failure === undefined ? { kind: 'failed', said: 'The recipe did not finish, and gave no reason.' } : failureOf(failure, input.position !== null);
    return failed.kind === 'place_lost' ? failed : { ...failed, answer };
  }
  if (came === undefined) return { kind: 'stop', said: 'This recipe no longer has an output.import.' };
  const records = recordsOf(came.rows, input.kinds);
  if (typeof records === 'string') return { kind: 'stop', said: records };
  const more = {
    ...(typeof came.total === 'number' && Number.isSafeInteger(came.total) && came.total >= 0 ? { total: came.total } : {}),
    ...(typeof came.account === 'string' || typeof came.account === 'number' ? { account: String(came.account) } : {}),
  };
  if ('list' in came) {
    const { list: name, last = null } = came;
    if (typeof name !== 'string' || name.trim() === '' || name.length > IMPORT_LIST_NAME_MAX) {
      return { kind: 'stop', said: `The recipe's output.import.list gave ${show(name)}, not a name for the list of at most ${IMPORT_LIST_NAME_MAX} characters.` };
    }
    // ⛔ Text is refused, "true" as well: taken for no, the list would wait for a part that never comes.
    if (last !== null && typeof last !== 'boolean') return { kind: 'stop', said: `The recipe's output.import.last gave ${show(last)}, neither true nor false.` };
    return { kind: 'handed_in', records, name, last: last === true, ...more };
  }
  // ⛔ `null` is the end. Anything else that is no place is a failure: read as the end, the rest would be missing without a word.
  if (came.next !== null && (typeof came.next !== 'string' || came.next === '')) {
    return { kind: 'stop', said: `The recipe's output.import.next gave ${show(came.next)}, not where the list goes on.` };
  }
  return { kind: 'part', records, next: came.next, ...more };
};
