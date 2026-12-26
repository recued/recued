/** D-187 policy-matrix retirement (slice 4) — the op-risk × stage-trust APPROVAL
 *  bridge the four live dispatch chokepoints call instead of the matrix's
 *  `lookupPolicy → mergePolicyWithContract → admitWithPolicyMatrix` chain.
 *
 *  Slice 3 stood up the two pure substrate primitives in `ingredient-catalog.ts`:
 *    - `resolveSimpleFormOperationPolicy({slug, risk_tier})` — the op-risk base for
 *      a simple-form ingredient (one ingredient = one op; op-risk IS the manifest
 *      `risk_tier`), run through the SAME `baseApprovalOrDeny` algebra catalog ops
 *      use (read→never, write/admin→ask, destructive→always).
 *    - `applyTrustCeiling(base, ceiling)` — RELAX an `ask`-class op to admit IFF its
 *      op-risk is at or below the trust `ceiling`; `always`-class (destructive /
 *      author opt-in) and `never`-class are untouched (the FLOOR trust can't cross).
 *
 *  This module is the WIRING glue (slice 4):
 *    - `resolveTrustCeiling(source, snapshot)` — which ceiling applies to a dispatch:
 *      contract-less (manual / trigger / schedule / auto / owner-direct) → the global
 *      owner/automation default `admin` (behavior-preserving — only destructive asks,
 *      reads/writes/admin run silent); contracted (chat / mcp / messenger under a
 *      contract) → the contract's trust, derived from the snapshot's
 *      `approval_required` (defaults LOW so an AI's writes surface for approval).
 *    - `admitByOpRisk(...)` — the single entry: base → ceiling RELAX → the review
 *      LIFT (commitment-proposal) → `AdmissionDecision`. The chokepoints map
 *      `verdict`/`detail` onto their own control flow exactly as they did for
 *      `admitWithPolicyMatrix`.
 *    - ⛔ the outbound-send LIFT IS GONE (D-177 §N.15.6; the owner, 2026-11-10:
 *      *"(mail-send, mail-post, slack-post) should join the risk & approval setting so
 *      that it is uniformed"*). It asked, by NAME, for a fixed list of sends and browser
 *      actions whenever a person drove, because the owner's chat took the `admin`
 *      ceiling, where their `ask` relaxed. The owner's chat now takes the `read` ceiling
 *      ({@link OWNER_CHAT_TRUST_CEILING}), so a send or a browser action asks there by its
 *      own approval, as every op does, and what the owner runs from the app relaxes, as
 *      every op does. No op is classified by its name to decide whether it asks.
 *
 *  APPROVAL (Layer 2) only. ACCESS (`contract × op → boolean`, Layer 1) stays the
 *  separate op-admission gate (`backend/server/src/op-admission-gate.ts`), layered on
 *  top of this decision by each dispatch host — never here. Pure: no I/O, no clock.
 *
 *  Spec: D-187 + `[[project_policy_matrix_retirement]]`. */

import type { ContractSnapshot, ExecutionSource } from './commits.js';
import { executionSourceHasContract, isDelegatedMcpToken } from './commits.js';
import { stripCorePrefix } from './core-pack.js';
import { grantRefusalSentence } from './grant-refusal-copy.js';
import {
  resolveSimpleFormOperationPolicy,
  type AuthorizationProvenance,
  type CatalogOperationResolution,
  type OwnerOverridePolicy,
  type TrustCeiling,
} from './ingredient-catalog.js';
import { isEveryTimeLiftReason } from './op-terms.js';
import type { RiskTier } from './ingredient.js';
import type { AdmissionDecision, AdmissionDenyCode } from './policy-enforcement.js';
import type { PreflightOverrideOffer } from './preflight-signal.js';
import { operationSpecHash } from './owner-operation-override.js';

// ════════════════════════════════════════════════════════════════
// Outbound-send slug set (relocated from policy-matrix-dispatch.ts)
// ════════════════════════════════════════════════════════════════

/** The kernel ingredients that deliver a message OUTSIDE the user's trust boundary
 *  to a third party — irreversible outbound communications. All `risk_tier: 'write'`.
 *  ⛔ Since D-177 §N.15.6 (2026-11-10) this set DECIDES NO APPROVAL: a send asks by its
 *  own approval like every op (in the owner's chat at the `read` ceiling, for the owner's
 *  automation at the same). It still names Recued's sends for the words a hold's Reason
 *  line uses and for `mail-send`'s attachment check. What follows is its history: it was
 *  the list the outbound-send lift re-raised to `ask` for a person driving.
 *
 *  A closed slug set rather than a manifest flag is deliberate (the policy decision
 *  sees only slug + risk_tier; a closed list mirrors the codebase idiom). Internal
 *  writes (annotation / note / task / link / shared-write / calendar / enrichment) are
 *  `write` too and stay silent — only the external-send slugs lift. Add a new send
 *  ingredient here when one ships (a future `telegram-send` is the documented sibling
 *  in `mail-post`'s description). */
export const OUTBOUND_SEND_INGREDIENT_SLUGS: ReadonlySet<string> = new Set([
  'mail-send', //         recued/mail-send — direct warehouse send (kind storage)
  'mail-post', //         recued-core/mail-post — email via connection.notification
  'slack-post', //        recued-core/slack-post — Slack via connection.notification
  // ⛔⛔ `notification-send` IS DELIBERATELY ABSENT (owner ruling 2026-08-20),
  // and it is the one removal this set has ever made. THE MEMBERSHIP TEST IS
  // "does the RECIPE author a destination?" — not "does a packet leave the
  // machine". Every slug listed here takes a per-call target the owner needs to
  // see before it goes: `to`, a channel, another server's owner. The
  // notification op's input is `{channels, text, title, link_url}` — it carries
  // NO recipient, and `channels` can only narrow to endpoints the owner
  // enrolled and switched on. So the review this lift renders would show the
  // owner a destination they configured themselves, about a message addressed
  // to them.
  //
  // The gate also cost more than it protected: the approval prompt IS a
  // notification on the SAME channels, so gating turned one interruption into
  // two and taught the owner to approve unread. D-177 N.12 had already ruled
  // this way for the rpc twin (`notification-handler.ts` — *"carries NO
  // recipient … not a trust-bypass"*); the recipe surface just disagreed with
  // it until now.
  //
  // ⚠ Removing it from this set is only HALF the fix and must not be done
  // alone: the lift is `user_self`-scoped, so de-listing frees the attended
  // owner while a cron still holds on the `read` ceiling. The tier moved to
  // `read` in the same commit (`kernel-op-registry.ts` carries the full
  // reasoning + the delegated-door consequence). Driven matrix in
  // `d-177-notification-send-is-not-a-send.test.ts`.
  // D-210 §7 — recued/notify-booking-visitor: a booking-visitor courtesy send. The
  // recipient (the visitor's sealed email) is resolved server-side, never authored by
  // the recipe — but it IS an irreversible external delivery, so it lifts identically to
  // mail-send. The owner reviews the BOOKING it is bound to at the preflight gate (the
  // raw address is deliberately not surfaced — it never left the substrate).
  'notify-booking-visitor',
  // 2026-12-24 — recued/mail-document-reminder-send: an email to a client, with an upload link the server makes for it.
  'mail-document-reminder-send',
  // D-177 P2b — recued/connection-mcp-write: a WRITE-classified tool on an enrolled
  // MCP connection is an external side-effect authored at dispatch time (the chat
  // Tier-3 path routes here via run-ingredient). Lifting it closes the N.12 hole. The
  // read sibling (connection-mcp-read) deliberately stays out — reads pass through.
  'connection-mcp-write',
  // D-234 § 234.4o — recued/peer-ask: putting a question on ANOTHER SERVER OWNER'S
  // SCREEN is an irreversible outbound act like any send here, and the owner was
  // asked ZERO times for it before this (an owner-initiated run takes the
  // contract-less `admin` ceiling, which admits `write` outright).
  //
  // ⛔⛔ IT IS SLUG-KEYED, WHICH IS ONLY CORRECT BECAUSE THE CARRIER NO LONGER
  // PROMPTS. On `via: 'recipe'` the ask travels the § 232 carrier, whose catalog
  // `ask.send` used to raise a SECOND prompt — so a slug-keyed lift would have
  // double-prompted that road, and § 234.4o's first cut routed around it with a
  // `via`-aware lift of its own. The real defect was one level down: that carrier
  // ran SOURCE-LESS, so it had no trust ceiling to relax its `write` and no
  // session-grant cell to make its prompt learnable. Now it inherits the declaring
  // run's `execution_source` (`deliverPeerAskAfterAnchor`) like the § 232 carrier
  // always did, relaxes at the owner ceiling, and the route stops mattering.
  // ⇒ ⚠ IF THE CARRIER EVER GOES SOURCE-LESS AGAIN, THIS MEMBERSHIP DOUBLE-PROMPTS
  // THE RECIPE ROAD. The two-server drive's per-road prompt COUNT is the guard.
  'peer-ask',
]);

/** True when `slug` is a known outbound external-communication send. A `core-<bare>`
 *  kernel alias (e.g. `core-mail-post`) is the SAME outbound send as its bare slug and
 *  must lift identically, so the prefix is stripped before the membership test —
 *  otherwise a published recipe could reach an outbound send via the core alias that
 *  bypasses the preflight-approval lift the bare slug triggers. */
export const isOutboundSendSlug = (slug: string): boolean =>
  OUTBOUND_SEND_INGREDIENT_SLUGS.has(stripCorePrefix(slug));

/** D-335 slice B — the kernel ingredients that type or click on a web page in
 *  the owner's browser, signed in as them. They name what a site pass covers
 *  ("Allow on <site>…", the chat's "Don't ask about browser actions") and the words
 *  a hold's Reason line uses. ⛔ Since D-177 §N.15.6 (2026-11-10) they decide no
 *  approval: each asks by its own approval, as every op does (it was lifted to `ask` by
 *  name for a person driving, reporting `review_send`, until then). */
export const BROWSER_ACTION_INGREDIENT_SLUGS: ReadonlySet<string> = new Set([
  'dom-write',
  'dom-click',
  // ⚠ Not opening a page (`dom-open`): a read since 2026-11-23 (the owner's ruling, `kernel-op-registry.ts`), it
  //   asks no one, so no site pass covers it and no hold names it.
  // Slice J — a sequence of typing, clicks and sends, asked once for all of them.
  'dom-act',
]);

export const isBrowserActionSlug = (slug: string): boolean =>
  BROWSER_ACTION_INGREDIENT_SLUGS.has(stripCorePrefix(slug));

// ════════════════════════════════════════════════════════════════
// Trust-ceiling resolution
// ════════════════════════════════════════════════════════════════

/** The global owner/automation trust ceiling for a contract-less dispatch — the home
 *  the seeded `(user, user_self)` baseline cell's `max_risk_without_approval: 'admin'`
 *  re-homes to (D-187 retirement). `admin` = reads/writes/admin run silent, only
 *  destructive asks. One GLOBAL value (not per-channel): the matrix's tighter
 *  `(chat | messenger, user_self)` `write` ceiling collapses into this — an admin-risk
 *  op now runs silent in chat/messenger too, a deliberate consequence of one owner
 *  ceiling. There is no per-deployment knob in slice 4; `session_grant_defaults` (the
 *  per-channel grantable-tier seed) re-homes to the contract substrate in slice 6. */
export const CONTRACT_LESS_TRUST_CEILING: TrustCeiling = 'admin';

/** The stage-trust ceiling for a CONTRACTED dispatch (a `contracted_user`, or a
 *  self-restricted `user_self`) — decision-1's "the contract's `max_risk_without_
 *  approval`, defaulting LOW so an AI's writes surface for approval." `read` is the LOW
 *  default: a read is never-class (it admits regardless of the ceiling), while write /
 *  admin op-risks exceed it and so SURFACE — they HOLD on a checkpointable path
 *  (recipe / chat / messenger) or REFUSE on the synchronous direct MCP path. This is
 *  the control-plane posture: an AI acting under a contract cannot write or administer
 *  silently.
 *
 *  D-209 #1 — the snapshot can carry the door's authored `max_risk_without_approval`,
 *  which `resolveTrustCeiling` reads in preference when the snapshot is the source's
 *  own door (contract_id match). The D-209 #1 AMENDMENT (owner-ratified 2026-07-17)
 *  NARROWS that to the `(webhook, anonymous)` door ALONE — see {@link
 *  resolveTrustCeiling}. Every other door takes this LOW default, and no row can
 *  raise it. */
export const CONTRACTED_DEFAULT_TRUST_CEILING: TrustCeiling = 'read';

/** D-177 §N.15.6 — the ceiling of the owner's OWN chat or messenger chat (`user_self`, no
 *  contract): the same LOW ceiling as the owner's automation. Every op the chat's AI runs there,
 *  itself or through a recipe it starts, follows its own approval: a `never` op runs, an `ask` op
 *  asks until the owner allows it for the conversation or a learned rule covers it, an `always` op
 *  asks every time. Only what the owner runs from the app relaxes (`CONTRACT_LESS_TRUST_CEILING`).
 *
 *  The owner, 2026-11-10, of a write set to ask: *"a write set to ask is an ask until it was
 *  allowed/learnt"*, then *"that lays the foundation of the approval system unformly, and
 *  automation/learner+grant/pre-approval function on top of this foundation"*. Until then the
 *  chat took the owner's `admin` ceiling and every `ask` there relaxed; sends and browser actions
 *  asked only because a by-name lift raised them back. */
export const OWNER_CHAT_TRUST_CEILING: TrustCeiling = 'read';

/** D-177 §N.15.7 — whether a dispatch is the owner's own chat or messenger chat, where an
 *  operation its AUTHOR set to `never` runs as authored although the risk floor raised it to `ask`
 *  (the owner, 2026-11-10: *"Their author's never"*). Elsewhere the floor holds it: a door, an AI
 *  app, the owner's unattended automation. Passed to the catalog and cli resolvers as
 *  `honor_authored_never` by the dispatches that hold the source. */
export const honorsAuthoredNever = (source: ExecutionSource): boolean =>
  (source.channel === 'chat' || source.channel === 'messenger') && !executionSourceHasContract(source);

/** D-209 #1 — the per-door AUTHORED ceiling, honored ONLY when the snapshot is the
 *  SOURCE'S OWN door (contract_id match): a snapshot resolved for some other contract
 *  must never raise this dispatch's trust. Absent field ⇒ undefined ⇒ the flat default.
 *
 *  ⛔ D-209 #1 AMENDMENT — this is scoped to a FUNCTION with exactly ONE call site (the `(webhook,
 *  anonymous)` branch of {@link resolveTrustCeiling}) rather than a value computed at the
 *  top of the resolver, DELIBERATELY: as a shared local it was one `??` away from every
 *  other door, and that is precisely the reach the D-209 #1 AMENDMENT pin exists to remove. Keep it
 *  callable from the webhook branch and nowhere else — a second call site is the bug. */
const authoredWebhookDoorCeiling = (
  source: ExecutionSource,
  contractSnapshot?: ContractSnapshot,
): TrustCeiling | undefined => {
  if (contractSnapshot?.max_risk_without_approval === undefined) return undefined;
  const contractId = (source as { contract_id?: unknown }).contract_id;
  return typeof contractId === 'string' && contractId === contractSnapshot.contract_id
    ? contractSnapshot.max_risk_without_approval
    : undefined;
};

/** The applicable stage-trust ceiling for a dispatch (decision 1). Contract-less
 *  (manual / trigger / schedule / auto / owner-direct, OR the unbound stdio/CLI owner on
 *  mcp) → the global owner/automation `CONTRACT_LESS_TRUST_CEILING` (`admin`, behavior-
 *  preserving). Contracted (a real bound contract / door) → `CONTRACTED_DEFAULT_TRUST_
 *  CEILING` (`read`, LOW) so the AI's writes/admin surface for approval. Reads admit
 *  either way (never-class), so the split only governs write+ ops.
 *
 *  The `mcp` channel is special-cased: it forces every source to `actor:
 *  'contracted_user'` + a `contract_id` (synthetic = the token id when unbound), so
 *  NEITHER the actor nor the contract_id can tell the owner from a delegated door. The
 *  honest discriminator is the `mcp_token_id`: only the owner's OWN local stdio /
 *  canonical-CLI client lacks a bearer and falls back to the reserved
 *  `STDIO_MCP_TOKEN_ID` sentinel; EVERY inbound door bearer (bound OR unbound) is stamped
 *  a derived token id by the HTTP transport. So mcp is contract-less (`admin`) IFF
 *  `mcp_token_id === STDIO_MCP_TOKEN_ID` (the owner), else contracted LOW (a delegated
 *  door — its writes surface, whether or not it carries a bound cap/expiry contract). The
 *  `contract_id`-vs-`mcp_token_id` synthetic-equality test it replaced WRONGLY admitted an
 *  unbound inbound door at the owner ceiling (codex slice-4 HIGH#2).
 *  Source-derivable on every mcp path (direct + recipe + raw-op) — no `boundContractId`
 *  threading.
 *
 *  D-207 slice 1 — the ANONYMOUS floor (the same bug class as HIGH#2, on reception).
 *  `contract-less` must mean "the owner, or the owner's own automation" — it must NEVER
 *  mean "an unauthenticated third party". The `(reception, anonymous)` source carries no
 *  `contract_id` FIELD at all (`commits.ts`), so `executionSourceHasContract` returned
 *  false for it and a public visitor's dispatch took the OWNER `admin` ceiling — where a
 *  `write` op RELAXES to `admit`, and the outbound-send lift (the "every external send
 *  surfaces" backstop, removed 2026-11-10) did not fire because it was scoped to `user_self`. The premise this
 *  comment used to carry — "every other channel's `contract_id` is always real" — was
 *  false for exactly this actor. An `anonymous` actor is therefore pinned to the CONTRACTED
 *  LOW ceiling by the ACTOR, independently of whether a door contract has been resolved
 *  onto the source yet: absence of a `contract_id` means "not yet bound to a door", not
 *  "the owner". This is a fail-closed floor, not the D-207 door design — the door's real
 *  grants still arrive via its `ContractSnapshot`; this guarantees no future caller can
 *  hand an unauthenticated visitor the owner ceiling by forgetting to set one. */
export const resolveTrustCeiling = (
  source: ExecutionSource,
  contractSnapshot?: ContractSnapshot,
): TrustCeiling => {
  if (source.actor === 'anonymous') {
    // D-209 #1 (W3) — the `webhook` channel is the ONE anonymous door that reads its
    // authored ceiling: a webhook is a machine endpoint the owner wired on BOTH sides
    // (enabled on Recued AND pasted in the vendor console) — the two-sided enrollment
    // IS the standing approval, expressed as the door's `max_risk_without_approval`
    // (§1.4, minted `'admin'`). Honored only on the source's own door (the
    // `doorCeiling` contract_id match above); an unstamped trigger row / missing
    // snapshot / dead door leaves `doorCeiling` undefined → the LOW default (and the
    // grant axis floors an anonymous no-contract dispatch to `PUBLIC_CONTRACT_ID`,
    // which denies — two fences, both closed).
    if (source.channel === 'webhook') {
      return authoredWebhookDoorCeiling(source, contractSnapshot)
        ?? CONTRACTED_DEFAULT_TRUST_CEILING;
    }
    // ⛔ A `reception` (human-facing) door stays PINNED at the LOW ceiling by the
    // READER, not just by mint convention — the rev-5 F3 rule: raising the
    // ceiling turns a qualifying `ask` straight into `admit`, skipping the
    // taint check, and a public form's inputs are exactly the prompt-injection
    // surface that check exists for. A webhook differs in kind: its payload is
    // still tainted data (origin_actor propagates), but its DISPATCH authority
    // was standing-approved by the two-sided enrollment above.
    return CONTRACTED_DEFAULT_TRUST_CEILING;
  }
  const contracted =
    source.channel === 'mcp'
      // The SHARED discriminator (`commits.ts`) — the grant axis's door clause asks
      // this same question of the same field, and an inlined copy here is how the two
      // drift apart.
      ? isDelegatedMcpToken(source.mcp_token_id)
      : executionSourceHasContract(source);
  // ⛔ D-209 #1 AMENDMENT (owner-ratified 2026-07-17) — the MODEL-DOOR PIN. A contracted dispatch
  // takes the LOW default and NO row may raise it. This NARROWS D-209 #1 (which read the
  // authored ceiling on any door) to the `(webhook, anonymous)` carve-out alone.
  //
  // THE RULE: an authored ceiling is admissible only where a MACHINE delivers a payload
  // to a deterministic path. Every door reached here has a MODEL in the decision loop —
  // `llm_gateway` and `mcp_chat` (a customer / external agent prompting the owner's AI),
  // `mcp` tools (a tool call whose CALLER is an agent: the wire format is not prose, but
  // the decision to call was made by a model reading arbitrary text), a contracted
  // `messenger` (a third party's message), and `reception` above (a stranger's form text,
  // read downstream by a model — the F3 rule). A raised ceiling turns a qualifying `ask`
  // straight into `admit` and SKIPS the taint check, so for these doors it reduces to
  // "let attacker-influenced text write silently". A webhook differs in kind: nobody's
  // model decided to call it — the vendor POSTed, and the two-sided enrollment IS the
  // standing approval (D-209 §1.4).
  //
  // THIS COSTS NO FRICTION, because the relief routes through the BOUNDED instrument
  // instead of the unbounded one: `(mcp, contracted_user)` and `(reception, anonymous)`
  // are SEEDED session-grant cells (`session-grant.ts`), so the owner approves ONCE and
  // the grant absorbs the rest under a TTL + use cap + tier cap it can never exceed. The
  // cells that are NOT seeded — `(chat, contracted_user)` (llm_gateway / mcp_chat) and
  // `(messenger, contracted_user)` — are deliberately closed: standing repeat authority
  // for an external party is a different trust posture, and those doors ask every time BY
  // DESIGN. An authored ceiling would have been the set-and-forget way around exactly
  // that ruling.
  if (contracted) return CONTRACTED_DEFAULT_TRUST_CEILING;
  // D-177 §N.15.6 — the owner's OWN chat or messenger chat. Everything that runs there, the
  // AI started: a call it makes itself, a recipe it runs, a browser action. So it follows each
  // op's own approval with nothing relaxed for the owner's presence, as the owner's automation
  // does, and grants, pre-approvals and the learner stand in on top.
  if (source.channel === 'chat' || source.channel === 'messenger') return OWNER_CHAT_TRUST_CEILING;
  // D-209 §1.4 — a CONTRACT-FREE dispatch. The owner acting DIRECTLY from the app (`user_self`
  // HID) takes the `admin` ceiling (present, full-permission → a write relaxes silent).
  if (source.actor !== 'system') return CONTRACT_LESS_TRUST_CEILING;
  // A contract-free `system` BACKGROUND dispatch, resolved by channel:
  //   - `housekeeping` — the server's own maintenance, outside the user-approval model →
  //                      `admin` (destructive still holds pending the §1.6 FULL refinement).
  //   - everything else (`reactive` materialize, `schedule`, a source-less / legacy fire)
  //     is UNATTENDED and not owner-direct → fail closed to the LOW `read` ceiling (HOLD).
  //     ⚠ D-215 slice 1a CORRECTION: this branch is where the owner's own AUTOMATION
  //     (schedule / auto-run) actually lands. The prior text claimed it "carries
  //     `OWNER_CONTRACT_ID` and already took the `read` (has-contract) branch above" —
  //     that stamp (D-209 §1.4) was REMOVED because it reached the SAME ceiling this
  //     line already gives, resolved to the same `undefined` on the grant axis
  //     (`gateGrantGoverningContractId` rejects the owner sentinel outright), and made
  //     the source contract-bearing — which made `gateRecipeAgainstPolicy` throw
  //     "requires a ContractSnapshot" on every fire. Background automation is
  //     CONTRACT-FREE by design; the HOLD posture is reached by CHANNEL, right here.
  // D-209 #1 (W3) — the flat `webhook → admin` interim branch is DELETED: the webhook
  // source is now `(webhook, anonymous)` and takes the per-door authored ceiling in the
  // anonymous branch above. A `(webhook, system)` source no longer exists
  // (`isExecutionSource` rejects it), so no webhook dispatch can reach this line.
  return source.channel === 'housekeeping'
    ? CONTRACT_LESS_TRUST_CEILING
    : CONTRACTED_DEFAULT_TRUST_CEILING;
};

// ════════════════════════════════════════════════════════════════
// Contracted per-tool ACCESS gate (the wildcard-door real gate)
// ════════════════════════════════════════════════════════════════

/** The per-tool ACCESS deny a contracted dispatch must still face: the tool slug must
 *  be in the contract snapshot's `allowed_tools` allowlist, else `tool_not_in_contract`.
 *  Returns the deny decision, or `null` when access is clear (contract-free → no gate;
 *  or the slug is granted).
 *
 *  WHY this stays at the chokepoint and is NOT folded into the op-admission gate
 *  (Layer 1): `op-admission-gate.ts` is PERMISSIVE for a WILDCARD door (empty
 *  `scope.operation_ids`) — its own comment says "its real gate is the per-token
 *  `ContractSnapshot.allowed_tools`". So `allowed_tools` is NOT redundant with the
 *  op-admission grant gate for wildcard doors; dropping it would let a wildcard door
 *  dispatch ANY tool. The D-187 matrix retirement removes the matrix's coarse
 *  `allowed_kinds` / `allowed_risk_tiers` gate (those ARE redundant with Layer-1 access
 *  + the owner/system trust posture) but PRESERVES this per-tool allowlist verbatim —
 *  it mirrors `evaluateToolAdmissibility`'s `allowed_tools` deny exactly
 *  (`policy.allowed_tools === snapshot.allowed_tools` after `mergePolicyWithContract`).
 *  Contract-FREE dispatches (owner HID / system channels) carry no snapshot and are
 *  ungated here — the op-admission gate skips them too (owner/system are trusted; their
 *  control is the op-risk approval, not a per-tool allowlist). Pure. */
export const admitContractToolAccess = (
  snapshot: ContractSnapshot | null | undefined,
  slug: string,
): AdmissionDecision | null => {
  if (!snapshot) return null;
  if (snapshot.allowed_tools.includes(slug)) return null;
  return Object.freeze({
    verdict: 'deny',
    code: 'tool_not_in_contract' satisfies AdmissionDenyCode,
    // A contract-only refusal: the owner's own calls carry no snapshot. It said "tool slug
    // '<slug>' not in contract.allowed_tools (<n> entries)" (`grant-refusal-copy.ts`).
    detail: grantRefusalSentence(`'${slug}'`, false, 'Ops or Recipes'),
  });
};

// ════════════════════════════════════════════════════════════════
// Commitment-proposal LIFT (D-192 F1 invariant 3)
// ════════════════════════════════════════════════════════════════

/** The dedicated PROPOSAL surface — the D-192 F1 capture producer's
 *  `commitment-propose` kernel ingredient (backing
 *  `core.work-entity.commitment.propose`). Deliberately DISJOINT from
 *  `commitment-create`: proposal is a review-then-approve surface, the
 *  plain create keeps the normal write posture (recipes minting
 *  `recipe_emitted` / extraction commitments under owner automation
 *  trust run silent, unchanged). */
export const COMMITMENT_PROPOSAL_INGREDIENT_SLUGS: ReadonlySet<string> = new Set([
  'commitment-propose',
]);

export const isCommitmentProposalSlug = (slug: string): boolean =>
  COMMITMENT_PROPOSAL_INGREDIENT_SLUGS.has(stripCorePrefix(slug));

/** Lift a commitment-PROPOSAL op-risk `admit` to `ask` for EVERY actor —
 *  unlike the removed outbound-send lift, which was `user_self`-scoped
 *  (D-192 F1 invariant 3: "approval-gated, never
 *  auto-from-AI — this holds even for DETERMINISTIC captures; the owner
 *  ratifies every one"):
 *    - `'system'` is NOT exempt: the unattended reactive fire IS the
 *      proposal producer — the whole point of the surface is that a
 *      capture becomes a HELD run for the D-173 inbox, so relaxing the
 *      unattended case would delete the surface's meaning (contrast a
 *      scheduled digest send, where the unattended relax is the
 *      feature);
 *    - `'contracted_user'` lifts too (its LOW ceiling already asks: the
 *      lift then only records the review, below);
 *    - `'user_self'` lifts: a human-driven propose is still a proposal
 *      (author it directly via `commitment-create` to skip review).
 *  A pure tightening, as the quote and workflow lifts: an `admit` or an `ask`
 *  becomes an `ask` carrying the review's `lift_reason`, a `deny` is left
 *  alone; `effective_risk_tier` preserved for audit. */
const liftCommitmentProposal = (
  res: CatalogOperationResolution,
  slug: string,
): CatalogOperationResolution => {
  // A quote release needs this provenance even when the ceiling already asks:
  // session grants and standing closures must never replace its own review.
  if (['customer-account-payment-correct','customer-account-payment-apply','customer-refund-correct','customer-refund-apply','customer-payment-correct','customer-invoice-credit','customer-invoice-credit-correct'].includes(stripCorePrefix(slug)) && res.verdict !== 'deny') {
    return { ...res,verdict: 'ask',approval: 'ask',authorization_provenance: {
      ...res.authorization_provenance,lift_reason: 'review_customer_payment',
    } };
  }
  if (stripCorePrefix(slug) === 'approval-workflow-continue' && res.verdict !== 'deny') {
    return { ...res, verdict: 'ask', approval: 'ask', authorization_provenance: {
      ...res.authorization_provenance, lift_reason: 'review_approval_workflow',
    } };
  }
  if (['quote-signoff-release', 'quote-completion-review'].includes(stripCorePrefix(slug)) && res.verdict !== 'deny') {
    return { ...res, verdict: 'ask', approval: 'ask', authorization_provenance: {
      ...res.authorization_provenance, lift_reason: 'review_quote_signoff',
    } };
  }
  if (res.verdict === 'deny' || !isCommitmentProposalSlug(slug)) return res;
  // ⛔ A ceiling that already asks still records the review (D-341). A standing pre-approval
  // waives a ceiling's ask but never a review, and tells the two apart by `lift_reason` alone.
  // Recorded only on `admit` before, a proposal a run held to reads asked with none: its ask
  // offered "Always allow for this schedule", and once granted, every later proposal was added
  // unseen.
  return {
    ...res,
    verdict: 'ask',
    approval: 'ask',
    authorization_provenance: {
      ...res.authorization_provenance,
      lift_reason: 'review_commitment',
    },
  };
};

/** D-177 with D-192 F1 — a review the owner gives each time: a proposed commitment, a quote's release
 *  or completion, a job a customer accepted, a customer payment. No session grant stands in for one:
 *  none is offered on its ask, minted from its answer, or matched against it. A hold stored before
 *  2026-11-10 may carry `review_send` (the removed send lift), which a session may relax.
 *  ⛔ The proposal was missing (found 2026-11-09): the other three were excluded by name at the gate,
 *  so a held proposal offered "Allow this session", and its grant admitted the next identical
 *  proposal unseen.
 *  D-410 slice 1a — an AI automation's cell asking is one too: inside an AI automation nothing stands
 *  in for an ask (§15.2), so no session grant is offered, minted or matched for it. */
export const reviewedEachTime = (lift_reason: string | undefined): boolean =>
  lift_reason === 'review_commitment' || lift_reason === 'review_quote_signoff'
  || lift_reason === 'review_approval_workflow' || lift_reason === 'review_customer_payment'
  || lift_reason === 'ai_automation_cell'
  // D-419 slice 3 — what a goal's own turn would send or change: its owner answers each time (G4).
  || lift_reason === 'review_goal'
  // D-410 slice 1b — a term that asks every time (Pay out, Buy, Refund, …): nothing stands in for it either (§15.2).
  || isEveryTimeLiftReason(lift_reason);

/** An op the gate holds for a review of its own, as `liftCommitmentProposal` reads it. */
const HELD_FOR_REVIEW: CatalogOperationResolution = {
  verdict: 'ask', operation_id: '', effective_risk_tier: 'write', operation_group: null, approval: 'ask',
  authorization_provenance: { pre_lift_approval: 'ask' }, granted: true,
};

/** D-341 — whether the gate holds every call of this op for a review of its own, whoever runs it
 *  and under any ceiling: a proposed commitment, a quote's release or completion, a workflow a
 *  customer accepted, a customer payment. No standing pre-approval stands in for a review, so the
 *  trigger's page lists such a write without offering one. A send has no review of its own (its
 *  approval decides, D-177 §N.15.6), so an unattended send may be pre-approved. */
export const opAlwaysReviewed = (slug: string): boolean =>
  liftCommitmentProposal(HELD_FOR_REVIEW, slug).authorization_provenance.lift_reason !== undefined;

/** D-410 slice 1b — which review the gate gives this op each time, if any: a kernel op's terms are derived from it
 *  (`kernel-op-terms.ts`), so the two cannot disagree. */
export const opReviewOf = (slug: string): AuthorizationProvenance['lift_reason'] =>
  liftCommitmentProposal(HELD_FOR_REVIEW, slug).authorization_provenance.lift_reason;

// ════════════════════════════════════════════════════════════════
// Why a hold asked — the Reason line for a hold no review explains
// ════════════════════════════════════════════════════════════════

/** What the Reason line needs to know about a hold that none of the review branches
 *  below explains (a send, a commitment, a customer payment, ...). */
interface TrustHoldContext {
  /** The pack's own tier for the action, before the owner's setting replaced it. */
  readonly declared_risk: RiskTier;
  readonly ceiling: TrustCeiling;
  readonly owner_override?: OwnerOverridePolicy;
  /** Who the dispatch is. Absent for the source-less probe
   *  ({@link admitByOpRiskWithoutQualityLifts}), whose one caller gates an action
   *  ONLY because the owner set a rule for it, so a hold there is that rule's. */
  readonly source?: ExecutionSource;
}

/** The subject of a ceiling hold's sentence: who may only do so much without asking.
 *  The same people the ask's "Started by:" line names (`startedByPhrase`), in the same
 *  words where they overlap. */
const heldRunSubject = (source: ExecutionSource): string => {
  switch (source.actor) {
    case 'system':
      return source.channel === 'housekeeping'
        ? 'This run'
        : 'Runs that start on their own, from a schedule or a trigger,';
    case 'contracted_user':
      return 'Anything that comes in through a door you opened';
    case 'anonymous':
      return 'Requests from outside this server';
    default:
      return 'This run';
  }
};

/** What a ceiling lets a dispatch do without asking. A `switch`, not a lookup: the
 *  ceiling is persisted trust data and may be malformed (`riskExceedsTrustCeiling`
 *  holds on one), and an unknown value must yield no claim rather than a wrong one.
 *  `admin` yields none either: only an always-ask action is held above it. */
const ceilingAllows = (ceiling: TrustCeiling): string | undefined => {
  switch (ceiling) {
    case 'none':
    case 'read':
      return 'can only read without asking you';
    case 'write':
      return 'can change data, but not account settings or access, without asking you';
    default:
      return undefined;
  }
};

/** The Reason line for a hold no review branch explains, in the owner's words.
 *
 *  ⛔ IN PLAIN WORDS (owner, 2026-10-20). It read "op '<id>' requires preflight approval
 *  under the active trust ceiling": an id, the gate's name and the field it reads, on
 *  the line meant to say WHY. Every sentence here is true for every hold that reaches
 *  it, so each one says only what the decision itself proves:
 *    - an always-ask action: the pack calls it irreversible, or the owner's own setting
 *      asks every time (a `risk` the owner raised to `destructive` counts as theirs);
 *    - a read that asks: only an approval set to ask holds a read, so the setting is
 *      the reason. "Can only read without asking you" would contradict the hold;
 *    - an ask the ceiling did not relax: who started it, and what they may do without
 *      asking. That is true whatever made the action count as more, the owner's own
 *      `risk` included, so it claims nothing about the action's tier;
 *    - anything else: a plain sentence that claims nothing.
 *
 *  ⚠ THIS IS OWNER PROSE, AND NO MODEL READS IT. "You" is the owner. A model would meet
 *  an ask's `detail` on two serve-only paths that cannot hold (a vendor read escalation,
 *  a raw op with no hold substrate); each words its refusal itself and never quotes
 *  this. */
const trustHoldReason = (
  res: CatalogOperationResolution,
  hold: TrustHoldContext,
): string => {
  const owner = hold.owner_override;
  const ownerSetting = owner?.approval !== undefined || owner?.risk !== undefined;
  if (res.approval === 'always') {
    if (res.effective_risk_tier === 'destructive' && hold.declared_risk === 'destructive') {
      return 'Recued asks before anything that can\'t be undone, even when you start it yourself.';
    }
    return owner?.approval === 'always' || owner?.risk === 'destructive'
      ? 'You set this action to ask you every time.'
      : 'This action is set to ask you every time.';
  }
  if (res.effective_risk_tier === 'read' || hold.source === undefined) {
    return ownerSetting
      ? 'Your settings for this action make it ask you first.'
      : 'This needs your approval before it runs.';
  }
  const allows = ceilingAllows(hold.ceiling);
  return allows !== undefined
    ? `${heldRunSubject(hold.source)} ${allows}.`
    : 'This needs your approval before it runs.';
};

// ════════════════════════════════════════════════════════════════
// CatalogOperationResolution → AdmissionDecision bridge + entry
// ════════════════════════════════════════════════════════════════

/** Map an op-risk resolution to the engine's `AdmissionDecision` (the shape the four
 *  chokepoints already branch on — `verdict` + `detail`):
 *    - `admit` → the bare admit;
 *    - `ask`   → `risk_tier` = the resolution's `effective_risk_tier` (audit-honest;
 *      a send carries `write`, not a reclassified tier); the `detail` distinguishes an
 *      outbound send (the user reviews the real recipient) and the other reviews from a
 *      trust hold, which {@link trustHoldReason} explains from `hold`;
 *    - `deny`  → a deny decision. UNREACHABLE for `admitByOpRisk` (it passes no
 *      `default_policy`, so `resolveSimpleFormOperationPolicy` only ever resolves
 *      `admit` / `ask`; the synthetic op is always declared + granted), so this branch
 *      is pure defence. The `op_risk_denied` code is the matrix-free "a policy
 *      layer refused this action" discriminator (D-187 slice 6 renamed it from
 *      `policy_matrix_denied` when the matrix modules were deleted). */
const mapResolutionToAdmission = (
  res: CatalogOperationResolution,
  slug: string,
  hold: TrustHoldContext,
  ownerOverrideOffer?: PreflightOverrideOffer,
): AdmissionDecision => {
  const ownerOverride = hold.owner_override;
  switch (res.verdict) {
    case 'admit':
      return Object.freeze({
        verdict: 'admit',
        authorization_provenance: res.authorization_provenance,
      });
    case 'ask':
      return Object.freeze({
        verdict: 'ask',
        risk_tier: res.effective_risk_tier,
        authorization_provenance: res.authorization_provenance,
        ...(ownerOverride !== undefined ? { owner_override: ownerOverride } : {}),
        ...(ownerOverrideOffer !== undefined
          ? { owner_override_offer: ownerOverrideOffer }
          : {}),
        ...(res.approval_clamped_from !== undefined
          ? { approval_clamped_from: res.approval_clamped_from }
          : {}),
        // These render VERBATIM into the ask body's "Reason:" line, so
        // they are owner-facing prose, not log text: no field syntax
        // (`risk_tier='write'` names the field the engine reads — the ask
        // already renders the tier as its consequence, in words), and no
        // spec citation (`(D-192 F1)` means nothing to the person being
        // asked). Each claim is unchanged.
        // D-234 § 234.4o — a peer ask is an outbound send, so it takes the send
        // branch's LIFT; it gets its own SENTENCE because the generic wording
        // ("delivers a message outside your trust boundary") describes a machine
        // boundary, and what the owner is actually being asked about is an
        // interruption of another PERSON. Prose only — the policy is identical.
        //
        // ⛔ IN PLAIN WORDS (owner, 2026-10-19): this read "outbound send 'mail-send'
        // delivers a message outside your trust boundary — preflight approval
        // required". The slug outlived that rewrite to say WHICH send, and was the
        // last id in the email's prose; the ask already says which send in the
        // owner's words (its opening, the card's Action row) and keeps the id on
        // its `Technical:` line, so the Reason says only why.
        //
        // ⛔ NOT "ALWAYS" (2026-11-08). These read "so Recued always asks you
        // first", which stopped being true: a browser action is let through by a
        // site pass, the chat's switch or a scheduled prompt's pre-approval, and an
        // unattended send held by its ceiling by a trigger's (D-341), and the very
        // ask carrying this line may offer one of them.
        detail: stripCorePrefix(slug) === 'peer-ask'
          ? 'This puts your question on another server owner\'s screen, so Recued asks you first.'
          : isOutboundSendSlug(slug)
            ? 'This sends a message to someone outside this server, so Recued asks you first.'
            : isBrowserActionSlug(slug)
              ? 'This acts on a web page in your browser, signed in as you, so Recued asks you first.'
            : stripCorePrefix(slug) === 'customer-refund-apply'
              ? 'Check the credit or the refund, and what stays owed, before it is recorded.'
            : stripCorePrefix(slug) === 'customer-refund-correct'
              ? 'Check what this refund will say, and what stays owed, before it is corrected.'
            : stripCorePrefix(slug) === 'customer-invoice-credit-correct'
              ? 'Check what this credit will say, and what stays owed, before it is corrected.'
            : stripCorePrefix(slug) === 'customer-invoice-credit'
              ? 'Check the credit, and what stays owed, before it is recorded.'
            : stripCorePrefix(slug) === 'customer-account-payment-correct'
              ? 'Check the payment, and what each invoice gets of it, before it is corrected.'
            : stripCorePrefix(slug) === 'customer-account-payment-apply'
              ? 'Check the payment, and what each invoice gets of it, before it is recorded.'
            : stripCorePrefix(slug) === 'customer-payment-correct'
              ? 'Check what this payment will say, and what stays owed, before it is corrected.'
            : stripCorePrefix(slug) === 'approval-workflow-continue'
              ? 'The customer accepted. Check the work or the workflow it starts before you say yes.'
            : stripCorePrefix(slug) === 'quote-completion-review'
              ? 'Read what the customer said about the finished work before its task is closed or opened again.'
            : stripCorePrefix(slug) === 'quote-signoff-release'
              ? 'The customer accepted this quote. Check the task and the invoice before you say yes.'
            : isCommitmentProposalSlug(slug)
              ? 'This proposes a commitment, and Recued adds it only once you approve.'
              : trustHoldReason(res, hold),
      });
    case 'deny':
      return Object.freeze({
        verdict: 'deny',
        code: 'op_risk_denied' satisfies AdmissionDenyCode,
        detail: `op '${slug}' denied by op-risk policy (${res.deny_reason ?? 'unspecified'})`,
        authorization_provenance: res.authorization_provenance,
      });
  }
};

/** D-187 slice 4 — the single op-risk × stage-trust APPROVAL entry the four matrix
 *  chokepoints call. Composes: simple-form op-risk base (`resolveSimpleFormOperationPolicy`)
 *  → stage-trust RELAX (`applyTrustCeiling`) → the review LIFT (`liftCommitmentProposal`)
 *  → `AdmissionDecision`. `ceiling` is the dispatch's applicable trust
 *  (`resolveTrustCeiling`); `source` names who a hold's Reason line speaks of. APPROVAL (Layer 2) only — the host layers the op-admission
 *  ACCESS gate (Layer 1) on top of the returned decision. Pure: no I/O, no clock.
 *
 *  ⚠ D-234 § 234.4o CARRIED A THIRD, ARGS-KEYED LIFT HERE FOR ONE COMMIT and it is
 *  gone: `peer-ask` is a plain member of the outbound-send set now, because the
 *  reason it could not be — the § 232 carrier raising a second prompt on
 *  `via: 'recipe'` — was a source-less nested run, fixed at its own layer. ⇒ Reach
 *  for a resolved-ARG lift only after checking whether the thing it routes around
 *  is a defect one level down; this one was, and the lift was 85 lines of correct
 *  code compensating for it. */
export const admitByOpRisk = (args: {
  readonly slug: string;
  readonly risk_tier: RiskTier;
  readonly ceiling: TrustCeiling;
  readonly source: ExecutionSource;
  readonly owner_override?: OwnerOverridePolicy;
}): AdmissionDecision => {
  // D-209 Slice B — the stage-trust ceiling is applied INSIDE the resolver now
  // (one relax code path for every op shape); this path no longer re-applies
  // `applyTrustCeiling` (the double-apply the spec removes). The commitment-proposal
  // review lift still composes OVER the relaxed resolution.
  const resolveAndLift = (
    ownerOverride: OwnerOverridePolicy | undefined,
  ): CatalogOperationResolution => {
    const relaxed = resolveSimpleFormOperationPolicy({
      slug: args.slug,
      risk_tier: args.risk_tier,
      ceiling: args.ceiling,
      ...(ownerOverride !== undefined ? { owner_override: ownerOverride } : {}),
    });
    return liftCommitmentProposal(relaxed, args.slug);
  };
  const lifted = resolveAndLift(args.owner_override);
  let ownerOverrideOffer: PreflightOverrideOffer | undefined;
  if (lifted.verdict === 'ask' && lifted.effective_risk_tier === 'read') {
    const simulated = resolveAndLift({
      ...args.owner_override,
      approval: 'never',
    });
    if (simulated.verdict === 'admit' && simulated.approval === 'never') {
      ownerOverrideOffer = {
        kind: 'never_ask',
        ingredient_id: args.slug,
        operation_id: args.slug,
        op_hash: operationSpecHash({
          operation_id: args.slug,
          risk_tier: args.risk_tier,
        }),
        approval: 'never',
      };
    }
  }
  return mapResolutionToAdmission(
    lifted,
    args.slug,
    {
      declared_risk: args.risk_tier,
      ceiling: args.ceiling,
      source: args.source,
      ...(args.owner_override !== undefined ? { owner_override: args.owner_override } : {}),
    },
    ownerOverrideOffer,
  );
};

/** D-202 task 4a — the op-risk verdict BEFORE the quality-review lift:
 *  simple-form op-risk base (`resolveSimpleFormOperationPolicy`) → stage-trust
 *  RELAX (`applyTrustCeiling`) → `AdmissionDecision`, with the commitment-proposal
 *  lift DELIBERATELY OMITTED. (The outbound-send lift it also omitted is gone, D-177
 *  §N.15.6: a send in the owner's chat now asks by its approval at the `read` ceiling, which
 *  this recompute keeps, so a quality delegation no longer skips an ask there; it would have
 *  to stand on a grant, as everything on the foundation does.) This is the
 *  AUTHORIZATION conjunct the D-202 three-conjunct gate composes against
 *  ({@link resolveQualityGateDecision}).
 *
 *  WHY strip exactly those two lifts and nothing else: they are the "review the
 *  AI output before it acts" surface — the very judgment a quality delegation
 *  removes (spec §0.1 / §1). Everything the trust CEILING itself holds is a
 *  genuine authorization concern a quality delegation must NEVER skip (§12.1):
 *    - an outbound send under the OWNER's `admin` ceiling has op-risk base
 *      `write` → RELAXES to `admit` here, so a matching quality delegation can
 *      auto-accept it (the lifted verdict was `ask` PURELY for the review);
 *    - the SAME send under a CONTRACTED door's LOW `read` ceiling stays `ask`
 *      (the AI is not authorized to send silently — quality can't grant that);
 *    - a `destructive` op stays `ask` at every ceiling (always-class — the
 *      ceiling can't cross it), so quality never auto-runs a destructive op.
 *  Takes no `source` — the two omitted lifts were its only consumer. Pure.
 *
 *  Reconstruction caveat: for a CATALOG op this re-derives from the effective
 *  `risk_tier` alone and does not see an authored `default_policy` override
 *  (which `resolveSimpleFormOperationPolicy` is passed none of). The v1 landing
 *  is the kernel simple-form `core.mail.send`, where this is exact; a catalog op
 *  carrying a `default_policy: 'ask'` would be reconstructed at its base tier.
 *  Noted for the region-decomposition slices; not reached by v1.
 *
 *  ⚠ SOUNDNESS BOUND — read before adding any new `ask` source to the admission
 *  chain (D-202 review Finding 1). This is a PARTIAL, args-BLIND recompute:
 *  op-risk × ceiling × the-two-lifts ONLY. ⚠ D-234 § 234.4o briefly added an
 *  args-keyed third lift here and then removed it; the bound never bent, and the
 *  reason it would have SURVIVED is worth keeping — a LIFT is omitted by this
 *  recompute BY CONSTRUCTION, so being blind to its inputs costs nothing. What
 *  the bound forbids is an args-keyed `ask` source that is NOT a lift.
 *
 *  It is a faithful stand-in for "would authorization admit this send" ONLY
 *  while `admitByOpRisk` (base + ceiling + these two lifts) is the admission's
 *  SOLE `ask` source — which it is today
 *  (every other gate DENIES, which throws before the D-202 ask-branch). The moment
 *  a non-lift `ask` source keyed off RESOLVED ARGS lands — notably the spec §1
 *  authorization **value-bounds** ("amount > $X → review", which `quality-
 *  delegation.ts` already documents as part of the re-derived authorization
 *  verdict) — this recompute CANNOT see it and would reconstruct `admit`, so a
 *  value-bound-tripped send carrying a quality delegation would wrongly SKIP the
 *  ask (a §12.1 violation). The robust fix at that point is to derive the D-202
 *  authorization conjunct by re-running the REAL admission with the review lift
 *  suppressed (a `suppressReviewLift` path through `evaluateAdmission` /
 *  `admitByOpRisk`), NOT this reconstruction. Sequence it with the value-bounds
 *  work; until then the quality skip is sound. */
export const admitByOpRiskWithoutQualityLifts = (args: {
  readonly slug: string;
  readonly risk_tier: RiskTier;
  readonly ceiling: TrustCeiling;
  readonly owner_override?: OwnerOverridePolicy;
  /** True for a source-less host that can durably surface the owner action. */
  readonly offer_owner_override?: boolean;
}): AdmissionDecision => {
  const resolve = (
    ownerOverride: OwnerOverridePolicy | undefined,
  ): CatalogOperationResolution => resolveSimpleFormOperationPolicy({
    slug: args.slug,
    risk_tier: args.risk_tier,
    ceiling: args.ceiling,
    ...(ownerOverride !== undefined ? { owner_override: ownerOverride } : {}),
  });
  const relaxed = resolve(args.owner_override);
  let ownerOverrideOffer: PreflightOverrideOffer | undefined;
  if (
    args.offer_owner_override === true
    && relaxed.verdict === 'ask'
    && relaxed.effective_risk_tier === 'read'
  ) {
    const simulated = resolve({ ...args.owner_override, approval: 'never' });
    if (simulated.verdict === 'admit' && simulated.approval === 'never') {
      ownerOverrideOffer = {
        kind: 'never_ask',
        ingredient_id: args.slug,
        operation_id: args.slug,
        op_hash: operationSpecHash({
          operation_id: args.slug,
          risk_tier: args.risk_tier,
        }),
        approval: 'never',
      };
    }
  }
  return mapResolutionToAdmission(
    relaxed,
    args.slug,
    // No `source`: a hold here is the owner's rule for this action (`TrustHoldContext`).
    {
      declared_risk: args.risk_tier,
      ceiling: args.ceiling,
      ...(args.owner_override !== undefined ? { owner_override: args.owner_override } : {}),
    },
    ownerOverrideOffer,
  );
};
