/** D-348 §8.8 slice 4c — path 2's suggestions as the server composes them (`arrival-suggestions.ts`): made from what
 *  the housekeeping scan kept, on each mail fact the bus carries (news only: a mailbox's first read emits none), run
 *  through `handleExecute` as a trial, every change held, and answered through the notification block, as the
 *  approval card answers. Made an automation (slice 4d): the draft saved through Kitchen's save, as the owner's, and
 *  armed as path 1's offer is (`arrivalArmingOf`).
 *
 *  ⚠ One composition: `compose-listeners.ts` calls it, and so does the composed mail-facts test server
 *  (`__tests__/helpers/mail-facts-live-server.ts`), so what a test suggests is suggested as the server suggests it. */

import {
  MAIL_FACT_EVENT_ENTITY_TYPE,
  MAIL_FACT_EVENT_PLATFORM,
  RpcError,
  type ExecutionSource,
  type RecipeDefinition,
} from '@recued/contracts';
import { PREPARED_PREFLIGHT_EDITS_KIND } from '@recued/gateway';
import type { NotificationBlock } from '@recued/notification';
import type { AuditLogStore, CheckpointStore } from '@recued/storage';
import type { WarehouseEvent, WarehouseEventBus } from '@recued/warehouse-events';

import type { ArrivalOffersDeps } from '../arrival-offers.js';
import { arrivalArmingOf, arrivalRecipesOf, type ComposeArrivalOffersInput } from './compose-arrival-offers.js';
import { createArrivalSuggestions, type ArrivalSuggestions } from '../arrival-suggestions.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { saveRecipeInline, type RecipeSaveHandlerDeps } from '../recipe-save-handler.js';
import type { RecipeStore } from '../recipe-store.js';
import { createArrivalMeasureStore } from '../storage/arrival-measure-store.js';
import type { ChatStore } from '../storage/chat-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { triggerEventContext } from '../triggers/event-context.js';
import type { TriggerPreapprovalOpDeps } from '../trigger-preapproval-ops.js';

export interface ComposeArrivalSuggestionsInput {
  readonly sources: Pick<ArrivalOffersDeps, 'db' | 'facts' | 'mailRow' | 'knownDomains'>;
  readonly audit: Pick<AuditLogStore, 'get'>;
  readonly recipes: Pick<RecipeStore, 'get' | 'getStored'>;
  /** How the gates read a recipe's writes, as path 1's offers read them (`arrivalOpDepsOf`). */
  readonly writes: () => TriggerPreapprovalOpDeps;
  readonly executeDeps: ExecuteHandlerDeps;
  readonly checkpoints: Pick<CheckpointStore, 'listByRun'>;
  readonly notificationBlock: Pick<NotificationBlock, 'submitAnswer'>;
  /** The vault's key: what the owner sees of a suggestion, and the owner's edits, are sealed with it. */
  readonly vaultKey: () => Uint8Array | null;
  readonly chat?: Pick<ChatStore, 'readRequestEvidenceWindow'>;
  readonly bus: Pick<WarehouseEventBus, 'subscribe'>;
  /** Slice 4d — Make it an automation: path 1's arming, and Kitchen's save. Absent ⇒ never made an automation. */
  readonly arming?: NonNullable<ComposeArrivalOffersInput['arming']> & { readonly recipeSave: RecipeSaveHandlerDeps };
  /** The server's time zone, for the dates in a rehearsal's scenario names. */
  readonly timeZone?: () => string | undefined;
}

/** Whose a recipe saved from a suggestion is: the owner's, as Kitchen's save and `recued_saveRecipe` save one. */
const OWNER_RECIPE_PUBLISHER = 'kitchen';

export interface ComposedArrivalSuggestions {
  readonly suggestions: ArrivalSuggestions;
  /** Settles once every fact heard so far has been considered (tests). */
  drained(): Promise<void>;
  dispose(): void;
}

export const composeArrivalSuggestions = (input: ComposeArrivalSuggestionsInput): ComposedArrivalSuggestions => {
  const measure = createArrivalMeasureStore(input.sources.db);
  const logger = { warn: (message: string, detail?: unknown) => console.warn(`[arrival-suggestions] ${message}`, detail ?? '') };
  const suggestions = createArrivalSuggestions({
    ...input.sources,
    patterns: () => measure.listPathTwoPatterns(),
    audit: input.audit,
    recipes: arrivalRecipesOf(input.recipes),
    writes: input.writes,
    codec: createPreapprovalCodec(input.vaultKey, 'Unlock Recued to see what it prepared.'),
    ...(input.chat?.readRequestEvidenceWindow !== undefined ? {
      requestOf: async ({ session_id, turn_id }: { session_id: string; turn_id: string }) => {
        const window = await input.chat!.readRequestEvidenceWindow!(session_id, turn_id, []);
        const request = window.messages.find((message) => message.turn_id === turn_id && message.role === 'user');
        return typeof request?.content === 'string' ? request.content : null;
      },
    } : {}),
    run: async ({ recipe, config, event, run_id }) => {
      const { trigger_id: _none, ...told } = (triggerEventContext('', event) as { event: Record<string, unknown> }).event;
      const event_kind = (told.topic as string[]).join('.');
      const execution_source: ExecutionSource = {
        channel: 'reactive', actor: 'system', event_kind, source_recipe: recipe.recipe_id,
      } as ExecutionSource;
      return handleExecute(input.executeDeps, {
        recipe: recipe as unknown as Record<string, unknown>,
        config: { ...config },
        trigger_source: 'reactive',
        execution_source,
        context: { event: told },
      }, { run_id, trial: true });
    },
    checkpoints: input.checkpoints,
    answerAsk: async (ask_id, option, edits) => {
      const outcome = await input.notificationBlock.submitAnswer({ ask_id, option, via: 'ui' }, edits === undefined
        ? undefined
        : {
          prepare: async () => ({
            kind: PREPARED_PREFLIGHT_EDITS_KIND,
            checkpoint_id: edits.checkpoint_id,
            arg_overrides: edits.arg_overrides,
            inbox_audit: { detail: edits.detail },
          }),
        });
      if (outcome !== 'answered') throw new RpcError('conflict', 'This suggestion was answered already.', 409);
    },
    ...(input.arming !== undefined ? { arming: {
      ...arrivalArmingOf(input.arming),
      saveRecipe: (recipe: RecipeDefinition) => {
        const saved = saveRecipeInline(input.arming!.recipeSave, recipe, OWNER_RECIPE_PUBLISHER);
        return { recipe_id: saved.recipe_id, publisher_id: OWNER_RECIPE_PUBLISHER };
      },
    } } : {}),
    ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
    logger,
  });
  let pending: Promise<void> = Promise.resolve();
  const unsubscribe = input.bus.subscribe(`data.${MAIL_FACT_EVENT_PLATFORM}.*.${MAIL_FACT_EVENT_ENTITY_TYPE}.*`,
    (event: WarehouseEvent) => {
      // One at a time, in the order heard: a suggestion's run reads what the one before it left.
      pending = pending.then(() => suggestions.consider(event)).catch((error) => {
        logger.warn('a fact could not be considered', { error });
      });
    });
  return {
    suggestions,
    drained: async () => {
      let seen: Promise<void> | undefined;
      while (seen !== pending) {
        seen = pending;
        await seen;
      }
    },
    dispose: unsubscribe,
  };
};
