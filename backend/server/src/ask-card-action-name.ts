/** The approval card's "Action" row, in the owner's words.
 *
 *  ⛔ IT SHOWED THE ACTION'S ID. A held send's card read "Action: mail-send"
 *  under a title in the owner's words ("Approve: Send a composed email"), the
 *  last engine word on it (owner, 2026-10-19). The ask names its action by id —
 *  `handler_payload.tool_slug`, the same value its `Technical:` line prints —
 *  and that id already leads to a name the owner can read:
 *    - a step of Recued's own has its switch's title: `mail-send` and
 *      `core.mail.send` are "Send an email" (until 2026-12-29 its manifest's name, and a
 *      calendar change read "Patch an event on a warehouse calendar collection");
 *    - any other ingredient has its manifest's name;
 *    - an action of an app's pack has one made of its id's own words (`packActionName`):
 *      `recued-core/hubspot.deal.update` is "Update deal · HubSpot".
 *  Neither ⇒ no name, and the card keeps the id in its technical bits.
 *
 *  ⚠ DISPLAY ONLY, and read off the ask itself: no store is touched, so naming
 *  costs the ask list nothing and can never fail it. */

import { ownStepName, packActionName } from '@recued/contracts';
import { PREFLIGHT_GATHERED_HANDLER_KIND, PREFLIGHT_HANDLER_KIND } from '@recued/gateway';
import type { PendingAsk } from '@recued/notification';

/** An ingredient's manifest, as far as naming needs it. */
export type ActionManifestLookup = (slug: string) => { readonly name?: unknown } | null | undefined;

/** The owner's name for the action an ask holds, or undefined when its id
 *  leads to none. */
export const heldActionName = (action: string, getManifest: ActionManifestLookup): string | undefined => {
  const name = ownStepName(action) ?? getManifest(action)?.name;
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : packActionName(action);
};

/** The payload naming an approval's held action: a call's own ask's, or the first member's of a
 *  round's gathered approval, whose members share their action (D-177 §N.15.9). */
const heldActionPayload = (ask: Pick<PendingAsk, 'handler_kind' | 'handler_payload'>): Record<string, unknown> | undefined => {
  if (ask.handler_kind === PREFLIGHT_HANDLER_KIND) return ask.handler_payload;
  if (ask.handler_kind !== PREFLIGHT_GATHERED_HANDLER_KIND || !Array.isArray(ask.handler_payload.members)) return undefined;
  const [first] = ask.handler_payload.members as unknown[];
  return first !== null && typeof first === 'object' && !Array.isArray(first) ? first as Record<string, unknown> : undefined;
};

/** Names the held action of a recipe's approval, or null. */
export const createAskActionNamer = (deps: { readonly getManifest: ActionManifestLookup }) =>
  (ask: Pick<PendingAsk, 'handler_kind' | 'handler_payload'>): string | null => {
    const payload = heldActionPayload(ask);
    if (payload === undefined) return null;
    // An AI agent's raw op is the action its ask names, not `tool_slug`, and
    // the card shows that ask's text as written.
    if (payload.raw_op_id !== undefined) return null;
    const action = payload.tool_slug;
    if (typeof action !== 'string' || action.trim() === '') return null;
    try {
      return heldActionName(action.trim(), deps.getManifest) ?? null;
    } catch {
      // A lookup that throws names nothing; it never costs the owner the list.
      return null;
    }
  };
