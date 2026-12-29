/** D-410 slices 12b and 12e — a book changed: the reminders that wait for the owner's yes are held against it a moment later,
 *  and not at the next sweep, up to five minutes on. ⛔ LIVE, 2026-12-26: a payment was written down, a goal looked at it five
 *  seconds later, and its page told its owner to say no to the client's reminder. The sweep had taken that back before the
 *  page was read. */
import type { EventBus } from '../events/bus.js';

/** Tells of each change of one book's records. Returns its stop. */
export type BookChanges = (changed: () => void) => () => void;

/** The changes of a pack's records, as the server announces them to its clients. */
export const recordChangesOf = (bus: Pick<EventBus, 'subscribe' | 'unsubscribe'>, owner: { readonly publisher: string; readonly pack_slug: string }): BookChanges => (changed) => {
  const subscriber = {};
  bus.subscribe(subscriber, { kinds: ['records'] }, (event) => {
    if (event.kind === 'records' && event.publisher === owner.publisher && event.pack_slug === owner.pack_slug) changed();
  });
  return () => { bus.unsubscribe(subscriber); };
};

/** How long after a change: what a recipe writes in steps is all there by then. A goal looks at the same change after five
 *  seconds (`goal-service.ts`), so by then what no longer holds is gone. */
export const FOLLOW_BOOK_AFTER_MS = 1_000;

/** Runs `follow` a moment after a change: once for several together, and never two at once. Returns its stop. */
export const followBook = (changes: BookChanges, follow: () => Promise<void>, failed: (error: unknown) => void): (() => void) => {
  let next: ReturnType<typeof setTimeout> | undefined; let following = false; let again = false; let stopped = false;
  const soon = (): void => {
    if (stopped || next !== undefined) return;
    next = setTimeout(() => {
      next = undefined;
      if (following) { again = true; return; }
      following = true;
      void follow().catch(failed).finally(() => {
        following = false;
        if (again) { again = false; soon(); }
      });
    }, FOLLOW_BOOK_AFTER_MS);
    next.unref?.();
  };
  const unsubscribe = changes(soon);
  return () => { stopped = true; unsubscribe(); clearTimeout(next); };
};
