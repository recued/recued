/** D-177 N.10 (2026-12-27) — a request that closed with no answer, and what whoever still answers it is told: on the page
 *  behind its link, at a button that could not be taken off, in reply to their email, and in the app and the Bridge.
 *  ⛔ Never silence, and never "already answered": they would believe their yes did something, while the newer request
 *  still waits. */

import type { PendingAsk } from './types.js';

/** Closed, and nobody's answer closed it: a newer ask took its place, or it was withdrawn. */
export const closedUnanswered = (ask: PendingAsk): boolean => ask.status === 'handled' && ask.answer === undefined;

/** At most 200 characters: what Telegram shows beside a press. True as well once the newer one was answered. */
export const closedUnansweredWords = (ask: Pick<PendingAsk, 'replaced'>): string => ask.replaced === true
  ? 'A newer approval has replaced this one and asks for this too, so an answer here changes nothing. If the newer one still waits, please answer that one.'
  : 'This request is no longer open, so an answer to it changes nothing. If a newer one asks for the same, please answer that one.';
