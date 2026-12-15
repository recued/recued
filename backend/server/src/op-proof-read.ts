/** D-410 slice 9, part 2 — how an op's proof reads its record (§3.4, 10): the pack's own read, run as the owner's own
 *  call through the same dispatch the owner's chat uses for a pack's op (`dispatchRawOp`), so it reaches the vendor on
 *  the connection the owner named, through the catalog gate, its access check and its audit, as a check read does.
 *  A read moves nothing: it runs without an ask (an op that asks first is refused, never held). */
import type { ExecutionSource } from '@recued/contracts';
import { buildPackOpResolution } from './pack-inventory.js';
import { dispatchRawOp, type RawOpDispatchDeps } from './raw-op-dispatch.js';
import type { OpProofRpcDeps } from './op-proof-rpc.js';

const NOT_FOUND_CODES: ReadonlySet<string> = new Set(['NOT_FOUND', 'API_NOT_FOUND']);

export const createOpProofRecordReader = (
  getDeps: () => RawOpDispatchDeps | undefined,
): NonNullable<OpProofRpcDeps['readRecord']> => async ({ ingredient_id, operation_key, connection, args, source }) => {
  const deps = getDeps();
  if (deps === undefined) throw new Error('running a pack\'s op is not wired on this server');
  if (deps.contractScan === undefined) throw new Error('this server holds no installed-pack inventory');
  // The pack that installed this ingredient, by its own address: `<publisher>.<pack>`.
  const resolution = buildPackOpResolution(
    () => deps.contractScan!('installed_pack', []),
    (slug) => deps.executorConfig.manifests.get(slug),
  );
  const pack_ref = [...resolution.entries()].find(([, binding]) => binding.catalog_slug === ingredient_id)?.[0];
  if (pack_ref === undefined) throw new Error(`no installed pack holds '${ingredient_id}'`);
  try {
    const outcome = await dispatchRawOp(deps, {
      opId: `${pack_ref}.${operation_key}`, args: { ...args, connection }, executionSource: source as ExecutionSource,
      // A read that would be held is not: nothing is minted or asked for a test (`not_asked`).
      askAfter: () => 'the proof test',
    });
    if (outcome.kind === 'result') return outcome.result;
    if (outcome.kind === 'refused') throw new Error(outcome.message);
    throw new Error(`reading it asks first ('${operation_key}')`);
  } catch (error) {
    const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
    if (typeof code === 'string' && NOT_FOUND_CODES.has(code)) return undefined;
    throw error;
  }
};
