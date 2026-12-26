/** D-219 item 2b — the owner's request, made safe to hand an authoring model.
 *
 *  Drafting a recipe from a learned case ships the owner's own words to a cloud
 *  or free-pool model. Recued aliases user content on BOTH its existing LLM
 *  boundaries — the chat egress and the wired enrichment-producer egress — so a
 *  third boundary matches or it is a regression, not a new feature.
 *
 *  🔑 **The model does not need the personal data.** It needs the INTENT and the
 *  shape of what happened, and then it writes a recipe whose parameters the
 *  owner fills. So this is not "alias the PII and hope" — an aliased request is
 *  a complete input for authoring, and the alias is actively USEFUL: a model
 *  reading `email pii.Person1 the quarterly report` has been handed the
 *  strongest possible cue that the recipient is a PARAMETER, which is exactly
 *  the `{{config.*}}` variable it should declare.
 *
 *  ⛔ **AND NOTHING IS RESTORED.** The chat path restores aliases before
 *  anything durable sees them; here that would be the defect. A restored draft
 *  bakes a real address into a recipe the owner then saves — the "always CC
 *  Alice" error arriving by the back door. An alias either becomes a variable or
 *  stays visibly fake in the Kitchen, where a person is looking at it.
 */

import { piiEgress } from '@recued/gateway';

import type { RetainedAliasCandidate } from './storage/chat-store.js';

export interface CaseDraftEgressDeps {
  /** Every value that the chat's own rows carry to be masked; undefined when one of
   *  them could not be read (`ChatStore.readAliasCandidates`).
   *
   *  ⚠ The session's OWN rows. X1 governs the PII layer reading OTHER sessions;
   *  the ledger, the values and the text being aliased here are all one
   *  session, which is the same unconditional own-session read the slot-ordering
   *  seeder already performs. */
  candidates(session_id: string): Promise<readonly RetainedAliasCandidate[] | undefined>;
  /** ⛔ A DETACHED store, NOT the live chat one.
   *
   *  Drafting is an offline read that can run WHILE a chat turn is in flight,
   *  and the live path deliberately serialises: it stages a ledger clone per
   *  request and commits it, precisely so two overlapping requests cannot
   *  allocate the same alias number to different people. Writing into the live
   *  ledger from outside that lease can have a later commit erase this
   *  allocation or publish conflicting numbering — corrupting the alias
   *  identity of a session the owner is actively reading.
   *
   *  A fresh store costs only that the numbering is per-draft rather than
   *  shared with the transcript, which is legibility, not safety. The ordering
   *  seed still runs, so the numbering is derived from the same durable rows. */
  ledgers: piiEgress.SessionLedgerStore;
  /** The deterministic numbering seed, so an alias in a draft means the same
   *  person it meant in that session's transcript. Optional: absent only
   *  degrades legibility, never safety. */
  seedSlotOrdering?: (
    ledger: ReturnType<piiEgress.SessionLedgerStore['getOrCreate']>,
    session_id: string,
  ) => Promise<void>;
}

export interface CaseDraftEgressResult {
  /** Safe to send. EMPTY when aliasing could not be established — see below. */
  prompt: string;
  /** False means the caller must draft WITHOUT the request text. */
  aliased: boolean;
}

/** ⛔ **FAILS CLOSED, and that inverts the sibling it borrows from.**
 *
 *  `createChatPiiSlotOrderingSeeder` fails OPEN by design: a locked vault or a
 *  harvest error leaves the numbering unseeded, which degrades legibility and
 *  gates no leak, so blocking the turn would cost more than it saves.
 *
 *  Here the values ARE the protection. A failure means we do not know which
 *  spans of this request are personal — and the one thing that must never
 *  follow from "we could not tell" is sending the raw text anyway. So an empty
 *  prompt is returned and the draft proceeds from the tool shape and the owner's
 *  own instruction, which is weaker and safe, rather than complete and not. */
export const aliasCasePromptForAuthoring = async (
  deps: CaseDraftEgressDeps,
  input: { session_id: string; prompt: string },
): Promise<CaseDraftEgressResult> => {
  const text = input.prompt.trim();
  if (text.length === 0) return { prompt: '', aliased: true };
  try {
    const candidates = await deps.candidates(input.session_id);
    // ⛔⛔ A GAP IS A FAILURE HERE, not a weaker success. The aliaser is seed-driven
    // with no fresh-value discovery, so a name from a row that could not be read is
    // not aliased: the request would go out raw, reported as `aliased: true`, which
    // ALSO suppresses the Kitchen's "thin draft" notice. Coverage we cannot vouch
    // for is not coverage.
    if (candidates === undefined) return { prompt: '', aliased: false };
    const ledger = deps.ledgers.getOrCreate(input.session_id);
    await deps.seedSlotOrdering?.(ledger, input.session_id);
    // ⚠ P1 is preserved by the primitive, not by us: it filters identifier
    // seeds to values actually PRESENT in this packet and allocates only after
    // that presence gate, so handing it the whole session's candidate set
    // cannot widen the session's reverse map.
    const { aliased } = piiEgress.aliasCandidateValuesForEgress(
      ledger,
      { prompt: text },
      candidates,
      [],
    );
    // ⚠ NOTHING IS ENUMERATED BACK to the caller, and an earlier version that
    // did was removed. The authoring prompt does not distinguish personal from
    // non-personal values at all: it is told the recipe must be REUSABLE, and
    // parameterising a recipient falls out of that rule exactly as
    // parameterising a folder does. A model that cannot apply it will not
    // produce a valid recipe anyway.
    //
    // 🔑 And aliasing makes the failure MORE visible, not less: a draft that
    // wrongly hard-codes `m1@d1.invalid` is obviously wrong to a person reading
    // it in the Kitchen, where a real address would have looked fine.
    return { prompt: aliased.prompt, aliased: true };
  } catch {
    return { prompt: '', aliased: false };
  }
};
