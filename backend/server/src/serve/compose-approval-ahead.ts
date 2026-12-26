/** D-420 §10 — "Always" ahead of a run (`approval-ahead.ts`) as `recued serve` composes it: over the stores a run asks and
 *  is answered with, so the question read here is the one its first run would be held on. Its own module, so a composed test
 *  runs this wiring rather than a copy of it. Undefined where a run asks nobody: no notification block, or no contracts. */
import { evaluateScopeRestrictions, readOwnerOperationOverride } from '@recued/contracts';

import { createApprovalAhead, type ApprovalAhead } from '../approval-ahead.js';
import { bodyNumbersAllowsRead } from '../body-numbers-setting.js';
import { vendorNeutralWriteTargets } from '../connection-convention-families.js';
import { buildPackOpResolution } from '../pack-inventory.js';
import { READ_FILE_OP, recipeSwitchesNeeded } from '../recipe-data-switches.js';
import type { AppContext } from './compose-app-context.js';
import type { ExecutionContext } from './compose-execution-context.js';
import type { StorageContext } from './compose-storage-context.js';

export const composeApprovalAhead = ({ storage, app, execution }: {
  readonly storage: Pick<StorageContext, 'triggerPreapprovalStore' | 'auditLog' | 'localManifestStore'>;
  readonly app: Pick<AppContext, 'chatInboundTokenStoreRef' | 'serverState'>;
  readonly execution: Pick<ExecutionContext, 'executeDeps' | 'executorConfig' | 'notificationBlock' | 'contractDefinitionStore' | 'grantEntryStore'>;
}): ApprovalAhead | undefined => {
  const { executeDeps, notificationBlock: block, contractDefinitionStore: definitions, grantEntryStore: grants } = execution;
  const keys = app.chatInboundTokenStoreRef, store = storage.triggerPreapprovalStore;
  const { checkpointStore: checkpoints, stopAllowing: stop, contractScan: scan } = executeDeps ?? {};
  if (!block || !definitions || !grants || !keys || !store || !checkpoints || !stop || !scan) return undefined;
  const manifestOf = (slug: string) => execution.executorConfig.manifests.get(slug);
  return createApprovalAhead({
    recipes: executeDeps.recipeStore, store, definitions, grants, block, checkpoints, stop,
    keys: () => keys.listTokens(),
    reading: () => {
      const packs = buildPackOpResolution(() => scan('installed_pack', []), manifestOf);
      return {
        lookups: {
          getManifest: manifestOf, packOps: () => packs, recipeOf: (id) => executeDeps.recipeStore.get(id),
          ownerRuling: (ingredient_id, operation_id) => readOwnerOperationOverride({ scan, ingredient_id, operation_id }),
          // A recipe is read as it is stored, so a write to "the CRM" is read on each one the owner has.
          neutralWriteTargets: (alias, verb) => vendorNeutralWriteTargets({ connectionStore: executeDeps.connectionStore,
            profiles: executeDeps.connectionOperationProfiles, localManifestStore: storage.localManifestStore }, alias, verb),
          heldReadAllowed: (source, slug, operation_id) => bodyNumbersAllowsRead(executeDeps.bodyNumbers, source, slug, operation_id),
        },
        opDeps: { manifestOf, packs },
      };
    },
    // By the two rules its run is refused by (`handleExecute`), for any run of it.
    switchesOff: (recipe, source) => recipeSwitchesNeeded(recipe, manifestOf).flatMap(({ entry }) => {
      const refused = entry === READ_FILE_OP ? executeDeps.opAdmissionGate?.isOpGranted(source, entry) === false
        : evaluateScopeRestrictions(executeDeps.contractOverlay?.resolveContractScopeRestrictions?.(source) ?? [], entry).verdict === 'deny';
      return refused ? [entry] : [];
    }),
    settingsOf: (recipe_id) => executeDeps.dishStore?.listByRecipe(recipe_id).find((dish) => dish.is_default)?.config_overlay ?? {},
    listBrowsers: () => execution.executorConfig.bridgeDispatcherRef?.()?.listBrowsers?.() ?? [],
    isPaused: () => app.serverState?.isPaused() === true,
    ...(storage.auditLog !== undefined ? { auditLog: storage.auditLog } : {}),
  });
};
