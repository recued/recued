/** D-437 — imports as `recued serve` composes them: the runs that read, the packs that save, the owner's notices, and the one
 *  entry in the history. */
import {
  executionSourceContractId, executionSourceHasContract, importOutcome, recipeSpendsPerRun, STDIO_MCP_TOKEN_ID, stepsOnlyRead, storageKeyWords,
  type ExecutionSource, type ImportStart,
} from '@recued/contracts';
import { buildAuditEntry } from '@recued/storage';

import { llmGatewayTokenId } from '../approval-resume-authority.js';
import { bundledPackName } from '../bundled-pack-source.js';
import { connectionIdentity, connectionRevision } from '../connection-revision.js';
import { handleExecute } from '../execute-handler.js';
import { createImports, type Imports, type ImportsDeps } from '../imports/import-service.js';
import { holdsOf, type ImportSource } from '../imports/import-part.js';
import { saveRefusal, saveTargetOf, type SaveTarget, type SaveTargetDeps } from '../imports/import-target.js';
import { importNotice } from '../imports/import-words.js';
import { readPackOperations, serverPackOperations } from '../pack-operation-source.js';
import { grantingRecipeEntry } from '../policy-gate.js';
import { createSingleOperationAdmission } from '../single-operation-admission.js';
import { aiAutomationNoticeInputs, sendAiAutomationNotice } from './compose-ai-automation.js';
import type { ExecutionContext } from './compose-execution-context.js';
import type { StorageContext } from './compose-storage-context.js';

export const composeImports = ({ storage, execution, packDir, appLabel, canRun, changed }: {
  readonly storage: Pick<StorageContext, 'db' | 'recordsStore' | 'auditLog' | 'publicAddress'>;
  readonly execution: Pick<ExecutionContext, 'executeDeps' | 'notificationBlock'>;
  /** Where the packs that ship with this server are. */
  readonly packDir?: string;
  /** What the owner calls the app a key belongs to. */
  readonly appLabel: (token_id: string) => string | undefined;
  readonly canRun: () => boolean;
  readonly changed: ImportsDeps['changed'];
}): Imports | undefined => {
  const { db, recordsStore: records, auditLog } = storage, { executeDeps } = execution, { contractScan: scan } = executeDeps;
  if (!db || !auditLog || !records || scan === undefined) return undefined;
  const targets: SaveTargetDeps = { scan, records, manifestOf: (slug) => executeDeps.executorConfig.manifests.get(slug) ?? null,
    packName: (owner) => bundledPackName(owner, packDir) ?? storageKeyWords(owner.pack_slug) };
  const connection = (name: string) => executeDeps.connectionStore?.get('api', name);
  const { approvalResumeAuthority: authority, contractOverlay, opAdmissionGate } = executeDeps;
  /** Whether an app's contract lets it save with this, as for a step of the same recipe: turned on by itself, or covered by the
   *  recipe it was given. Whether to ask is no matter here: nothing is saved before somebody's yes. */
  const contractRefusal = (target: SaveTarget, source: ImportSource, recipe_id: string): ReturnType<typeof saveRefusal> => {
    const { execution_source } = source;
    if (!executionSourceHasContract(execution_source)) return undefined;
    const held = holdsOf({ authority }, source);
    if ('refused' in held) return { said: held.refused, for_now: held.for_now };
    const { contract_snapshot } = held;
    const decision = createSingleOperationAdmission({
      source: execution_source, manifest: (slug) => executeDeps.executorConfig.manifests.get(slug), contractScan: scan, contractOverlay, opAdmissionGate,
      ...(contract_snapshot !== undefined ? { contract_snapshot } : {}),
      granted_recipe_steps: grantingRecipeEntry(recipe_id, contract_snapshot) !== undefined, recipeCoversOp: () => true,
    })(target.catalog, {}, target.operation);
    return decision?.verdict === 'deny' ? { said: decision.detail, for_now: decision.code === 'server_paused' } : undefined;
  };
  const appName = (source: ExecutionSource): string => {
    const key = source.channel === 'mcp' ? source.mcp_token_id : llmGatewayTokenId(source);
    return key === STDIO_MCP_TOKEN_ID ? 'a local AI app' : (key !== null && appLabel(key)?.trim()) || 'an AI app';
  };
  const notices = aiAutomationNoticeInputs({ block: execution.notificationBlock, auditLog, publicAddress: storage.publicAddress });
  const imports = createImports({
    db, records, recipes: executeDeps.recipeStore, canRun, changed,
    execute: (request, internal) => handleExecute(executeDeps, request, internal),
    authority,
    onlyReads: async (recipe) => {
      const roster = (await readPackOperations(serverPackOperations(executeDeps, packDir)))();
      return stepsOnlyRead(recipe, roster) && !recipeSpendsPerRun(recipe, roster);
    },
    targetOf: (op) => saveTargetOf(targets, op),
    refusalOf: (target, source, recipe_id) => saveRefusal(targets, target, source.execution_source) ?? contractRefusal(target, source, recipe_id),
    isOwnApp: (source) => {
      const contract_id = executionSourceContractId(source);
      return contract_id === undefined || contractOverlay?.resolveBoundContractKind?.(contract_id) !== 'customer_instance';
    },
    appName,
    accountOf: (name) => connectionRevision(connectionIdentity(connection(name), executeDeps.connectionStore?.getAuthSourceId?.('api', name))),
    connectionName: (name) => connection(name)?.display_name,
    tell: (news) => {
      const { notify } = notices;
      if (notify === undefined) return;
      const { recipe_id } = news.import;
      void sendAiAutomationNotice({ ...notices, notify }, { message: importNotice(news), place: `#recipes/${encodeURIComponent(recipe_id)}`, target: recipe_id })
        .catch(() => { /* the recipe's page shows it */ });
    },
    record: async (row, view) => {
      const { config, dish_id } = JSON.parse(row.request) as ImportStart, { execution_source, instance_id } = JSON.parse(row.source) as ImportSource;
      const ended_at = row.ended_at ?? Date.now();
      await auditLog.append(buildAuditEntry({
        run_id: row.import_id, recipe_id: row.recipe_id, recipe_hash: row.recipe_digest,
        commit_status: row.phase === 'finished' ? 'succeeded' : 'cancelled', now: ended_at, duration_ms: ended_at - row.created_at, errors: [],
        run_yield: { steps_run: 0, steps_skipped: 0, items_total: view.read, items_failed: view.refused },
        config_snapshot: config ?? {}, trigger_source: 'manual', run_mode: 'manual', execution_source, output_string: importOutcome(view),
        ...(dish_id !== undefined ? { dish_id } : {}), ...(instance_id !== undefined ? { instance_id } : {}),
      }));
    },
  });
  // What runs recipes is composed before this. The owner's page, the chat and an app's call find it there.
  Object.assign(executeDeps.imports ??= {}, { start: imports.start, one: imports.one, stopOwn: imports.stopOwn, yes: imports.yes, page: imports.page });
  return imports;
};
