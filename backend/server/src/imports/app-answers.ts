/** D-437 §4.8, §5 — an app's own import, in the answers it already has for a held call (`recued_actionStatus`) and for stopping a
 *  run. */
import { deriveChannelSessionId } from '@recued/gateway';
import { IMPORT_PAGE_MAX, IMPORT_PAGE_USUAL, RpcError, type ExecutionSource, type ImportView } from '@recued/contracts';

import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { importProgress } from './import-words.js';

/** `paused`: it keeps its place, and goes on when it is resumed, or when its recipe is run again after a problem. */
export type ImportActionStatus = 'running' | 'awaiting_approval' | 'paused' | 'completed' | 'cancelled';

const statusOf = ({ phase, halted }: ImportView): ImportActionStatus => {
  if (halted !== undefined) return 'paused';
  switch (phase) {
    case 'review': return 'awaiting_approval';
    case 'kept': case 'finished': return 'completed';
    case 'cancelled': return 'cancelled';
    default: return 'running';
  }
};

/** ⛔ Without the review's examples and warnings: they show values the pack has now, and how much it holds, which the app may
 *  not be allowed to read. */
export const importActionState = (one: ImportView) => {
  const { import_id, recipe_id, phase, review, waiting, halted, created_at, updated_at } = one, status = statusOf(one);
  const { read, total, done, to_save, saved, updated, same, left, refused, problems } = one;
  // ⚠ Model-facing.
  const how = phase === 'kept' && read > 0 ? ' Ask again with after: "" for the first of them. Each answer says what after takes next.' : '';
  return {
    action_ref: import_id, run_id: import_id, recipe_id, status, terminal: status === 'completed' || status === 'cancelled',
    status_message: `${importProgress(one, 'ai')}${how}`,
    import: {
      phase, read, ...(total !== undefined ? { total } : {}), ...(waiting !== undefined ? { waiting } : {}), ...(halted !== undefined ? { halted } : {}),
      ...(review !== undefined ? { review: { review_id: review.review_id, new: review.new, changed: review.changed, same: review.same,
        refused: review.refused, can_take: review.can_take, ...(review.again === true ? { again: true } : {}) } } : {}),
      done, to_save, saved, updated, same, left, refused, problems,
    },
    created_at, updated_at,
  };
};

/** What `recued_actionStatus` answers about an import of the caller's: how far it is, and with `after` a page of a list that was
 *  read for them. Undefined: none of theirs goes by this. */
export const importAnswer = (imports: ExecuteHandlerDeps['imports'], { action_ref, after, limit = IMPORT_PAGE_USUAL }: { action_ref: string; after: unknown; limit: unknown },
  source: ExecutionSource): object | { refused: string } | undefined => {
  const one = imports?.one?.(action_ref, source);
  if (one === undefined || after === undefined) return one && importActionState(one);
  if (typeof after !== 'string' || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
    return { refused: 'after is text, "" for the first page, and limit a whole number above 0.' };
  }
  try {
    const page = imports?.page?.(action_ref, { after, limit: Math.min(limit, IMPORT_PAGE_MAX) }, source);
    return page && { action_ref, ...page };
  } catch (error) {
    if (error instanceof RpcError) return { refused: error.message };
    throw error;
  }
};

/** Stops one of the caller's own: an import first, since it goes on when no run of its recipe is under way.
 *  ⛔ Both doors ask here, the chat and an app's. The chat said "stopped" of a run while the import went on (2026-12-29). */
export const stopOwn = (deps: Pick<ExecuteHandlerDeps, 'imports'> & { registry: NonNullable<ExecuteHandlerDeps['inFlightRegistry']> },
  what: { run_id: string } | { recipe_id: string }, source: ExecutionSource) =>
  deps.imports?.stopOwn?.(what, source) ?? deps.registry.stopOwnRun(deriveChannelSessionId(source), what);
