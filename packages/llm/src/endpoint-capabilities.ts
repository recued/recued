/** Endpoint capability detection — what an endpoint ACTUALLY accepts, learned
 *  from what it refuses, never from what someone declared.
 *
 *  Two capabilities live here, and they are the same problem twice:
 *    - the `system` wire role  (was an owner-facing picker; now detected)
 *    - native JSON mode        (still owner-DECLARED via `supports_json`,
 *                               and the declaration is not verified)
 *
 *  Both are discovered the same way: send the capable form, and if the
 *  endpoint refuses AT THE REQUEST BOUNDARY, drop that one thing and retry.
 *  Both refusals cost zero completion tokens, which is what makes retrying
 *  compatible with the zero-retry policy.
 *
 *  ── Why this exists at all ─────────────────────────────────────────
 *  A handful of OpenAI-compatible endpoints reject a `system` role outright:
 *  early reasoning models, and self-hosted servers whose chat template has no
 *  system turn. Recued used to answer that with an owner-facing setting — a
 *  `system / user / assistant` picker in Settings → AI/Models, stored PER
 *  SURFACE. Three things were wrong with it:
 *
 *  1. It asked the owner for a fact only the ENDPOINT knows. The only way to
 *     discover the answer is to send a request and read the 400 — which is
 *     what this module does, once, instead of asking.
 *  2. It was stored on the wrong thing. Role support is a property of
 *     (provider, base_url, model); the setting lived on the surface. One chat
 *     surface routes to a BYOK slot that accepts `system` and a free-pool entry
 *     that does not, and one surface-level value cannot be right for both.
 *  3. Its three options read as three prompt slots. There has only ever been
 *     ONE stored string per surface delivered as ONE message — the picker's
 *     vocabulary described a data shape the substrate does not have.
 *
 *  ⚠ `system` is not merely the sensible default — on two of the three
 *  first-party adapters it is the only value that composes correctly.
 *  `adapters/anthropic.ts` (`splitSystem`) promotes a system message into
 *  `body.system`; `adapters/google.ts` (`splitGoogleMessages`) promotes it into
 *  `system_instruction`. Demote it there and the prompt falls out of the
 *  dedicated instruction channel into the ordinary conversation — losing
 *  Anthropic prompt caching, and weakening adherence to the AIOutput contract,
 *  which is the part that most needs it. So demotion must be driven by an
 *  actual refusal, never by preference. It is.
 *
 *  ── Shape ──────────────────────────────────────────────────────────
 *  Modelled on `isJsonModeRejection` / `completeWithJsonFallback` in
 *  `executor.ts`, which solves the identical problem for the native JSON-mode
 *  param, and for the same reason: the rejection lands at the REQUEST boundary,
 *  before any completion tokens are billed, so retrying once preserves the
 *  zero-retry policy (one successful call = one billing event).
 *
 *  🔑 THE MEMORY IS IN-PROCESS *AND* PERSISTED — the trade this comment once
 *  named as hypothetical was taken in `243521a2a`, and the objection was
 *  ANSWERED rather than overruled. This package still owns the in-memory truth;
 *  the server owns storage, hydrating at boot via
 *  {@link hydrateEndpointCapabilities} and writing through the
 *  {@link onEndpointCapabilityLearned} durability seam (`packages/` cannot
 *  import `backend/`, so the seam is the whole mechanism).
 *
 *  The original objection was that a persisted "this endpoint refuses system"
 *  becomes a cache with no way to see it and no way to clear it — the
 *  invisible-stuck-setting the picker was removed for. That is still the
 *  governing constraint, and it is why durability shipped WITH
 *  {@link forgetEndpoint} and a re-probe rather than on its own: a wrong
 *  detection is undoable by the owner instead of permanent. What persistence
 *  buys is that the cost of being wrong is no longer paid again on every boot.
 *
 *  ⛔ SO THE THING TO PRESERVE IS THE CLEARABILITY, NOT THE FORGETFULNESS. A
 *  future change that keeps the write and drops the forget/re-probe path
 *  recreates exactly the setting this design was built to avoid, and it will
 *  look like a simplification when it does. */

import { createHash } from 'node:crypto';
import type { ContentPart, LLMMessage, LLMSlot } from './types.js';
import { LLMError } from './types.js';
import { joinTextParts } from './adapters/content-parts.js';
import { THINKING_SWITCH_FIELDS, thinkingStepCount } from './thinking-switch.js';

/** The shapes endpoints actually use to say "not that role".
 *
 *  ⛔ NARROW ON PURPOSE, same discipline as `isJsonModeRejection`: a false
 *  negative costs one surfaced error the owner can act on; a FALSE POSITIVE
 *  silently rewrites the prompt's structure and masks a real bad request.
 *
 *  ⚠ "roles must alternate" is deliberately NOT here. It is a different fault,
 *  and demoting a system message is one of the things that CAUSES it — treating
 *  it as a system-role refusal would make this module retry itself into the
 *  very error it was reacting to. */
const SYSTEM_ROLE_REJECTION_RE = new RegExp(
  [
    // OpenAI reasoning-model shape:
    // "Unsupported value: 'messages[0].role' does not support 'system' with this model."
    'messages\\[\\d+\\]\\.role[\'"`]?\\s+does not support\\s+[\'"`]?system',
    // "System role not supported" / "system messages are not supported"
    'system\\s+(?:role|message)s?\\s+(?:is\\s+|are\\s+)?(?:not supported|unsupported)',
    // "'system' is not a valid role" / "'system' role is not supported"
    '[\'"`]system[\'"`]\\s*(?:role\\s*)?(?:is\\s+)?(?:not\\s+(?:a\\s+valid|supported)|unsupported)',
    // "only user and assistant roles are supported"
    'only\\s+user\\s+and\\s+assistant\\s+roles?\\s+are\\s+supported',
  ].join('|'),
  'i',
);

/** Did the provider reject the request BECAUSE of the `system` role?
 *
 *  Gated exactly like `isJsonModeRejection`: a non-retryable `LLMError` only.
 *  Auth / rate-limit / 5xx are retryable and are excluded so they still surface
 *  and still reroute; `AI_TOKEN_BUDGET_EXCEEDED` is excluded because an
 *  over-long prompt is not a role problem and demoting would not fix it. */
export const isSystemRoleRejection = (e: unknown): boolean =>
  e instanceof LLMError
  && !e.retryable
  && e.code !== 'AI_TOKEN_BUDGET_EXCEEDED'
  && SYSTEM_ROLE_REJECTION_RE.test(e.message);

/** What actually determines the answer. NOT the slot key: an owner who repoints
 *  slot_1 at a different model must get a fresh probe, and two slots sharing one
 *  local server + model must share one answer. `api_key` is deliberately absent
 *  — rotating a key does not change a chat template, and keying on a secret
 *  would put it in a process-lifetime map. */
export const endpointFingerprint = (
  slot: Pick<LLMSlot, 'provider' | 'base_url' | 'model' | 'ai_connection_id'>,
): string =>
  (slot.ai_connection_id ? 'account:' + slot.ai_connection_id + ' ' : '') + `${slot.provider} ${slot.base_url ?? ''} ${slot.model}`;

const unsupported = new Set<string>();

/** Record that this endpoint refuses `system`, so the next call demotes up
 *  front instead of paying the rejection again. Process-lifetime only — see the
 *  module header for why that is the design and not a shortcut. */
export const noteSystemRoleUnsupported = (slot: LLMSlot): void => {
  const key = endpointFingerprint(slot);
  unsupported.add(key);
  announce(key);
};

export const systemRoleUnsupported = (slot: LLMSlot): boolean =>
  unsupported.has(endpointFingerprint(slot));

/** Test seam. Also the "forget everything and re-probe" lever if a caller ever
 *  wants one (e.g. after the owner edits provider settings). */
export const resetEndpointCapabilities = (): void => {
  unsupported.clear();
  jsonUnsupported.clear();
  thinkingUnsupported.clear();
  thinkingStepRefusals.clear();
  roomNeeded.clear();
  roomRefused.clear();
  windowRoomNeeded.clear();
  windowRoomRefused.clear();
  schemaUnsupported.clear();
  contextBounds.clear();
  tokenRatios.clear();
  imageSeen.clear();
};

// ── Picture input ───────────────────────────────────────────────────
//
// ⛔⛔ THE ONE CAPABILITY HERE THAT IS PROVEN, NOT REFUSED — AND THE DEFAULT IS
// THE OTHER WAY ROUND. The facts above are learned from a refusal and default
// to "supported", because guessing wrong costs one extra round trip. A picture
// cannot work that way: a model that cannot see sometimes REFUSES the image
// (a 400) and sometimes accepts the request, drops the image and answers
// anyway — "no, there is nobody at the door" from a model that never saw the
// door. Nothing in the response tells the two apart. So picture input is only
// believed once Test connection has shown the model a picture whose answer
// cannot be guessed and read the answer back (`probeLlmSource`).
//
// Before this existed, a source could only see pictures if `modalities.image`
// was typed into its stored config, and nothing in the product could type it:
// no screen, no CLI flag. Every `ai-*` step given a picture, and the unattended
// caption producer, refused with AI_MODALITY_UNSUPPORTED for every owner.
//
// ⚠ NOT FORGOTTEN BY `forgetEndpoint`, unlike everything above. Forgetting is
// harmless for a refusal (the default is optimistic, the next call re-learns)
// and harmful here: the default is "cannot", so a Test that failed for an
// unrelated reason — a rate limit, a timeout — would switch off every camera
// check the owner relies on, silently. Only a picture check that reached a
// VERDICT changes this, in either direction.

const imageSeen = new Set<string>();

type EndpointIdentity = Pick<LLMSlot, 'provider' | 'base_url' | 'model'>;

/** Record a picture check's verdict for this endpoint: `true` once the model
 *  read the test picture back, `false` when it refused it or answered wrong. */
export const noteImageInput = (slot: EndpointIdentity, seen: boolean): void => {
  const key = endpointFingerprint(slot);
  if (seen) imageSeen.add(key);
  else imageSeen.delete(key);
  // The verdict rides the announcement EXPLICITLY — see `EndpointCapabilityNote
  // .image_input_seen` for why storage must not read it off the memory.
  announce(key, { image_input_seen: seen });
};

/** Has this endpoint been shown to see pictures? Keyed on provider + base_url
 *  + model like everything here, so pointing a source at another model starts
 *  from "not shown" and two sources on one model share the answer. */
export const imageInputSeen = (slot: EndpointIdentity): boolean =>
  imageSeen.has(endpointFingerprint(slot));

/** Drop everything learned about ONE endpoint, so the next call re-detects.
 *
 *  ⛔ THIS IS WHAT KEEPS THE CACHE FALSIFIABLE, and `probeLlmSource` calls it
 *  before every probe. Without it a probe is SELF-CONFIRMING: the fallback
 *  reads the memory and sends the degraded request up front, so the probe never
 *  re-tests the capability and reports back the very thing that was already
 *  cached. In-process that is a wart a restart clears. Persisted, it is a
 *  permanent verdict that no affordance in the product can overturn — which is
 *  precisely the invisible-stuck-flag this whole line of work removed once
 *  already. */
export const forgetEndpoint = (slot: LLMSlot): void => {
  const key = endpointFingerprint(slot);
  unsupported.delete(key);
  jsonUnsupported.delete(key);
  thinkingUnsupported.delete(key);
  thinkingStepRefusals.delete(`${key} on`);
  thinkingStepRefusals.delete(`${key} off`);
  roomNeeded.delete(key);
  roomRefused.delete(key);
  windowRoomNeeded.delete(key);
  windowRoomRefused.delete(key);
  schemaUnsupported.delete(key);
  // ⛔ The learned window is forgotten too. The module header's governing
  // constraint is CLEARABILITY, and a bound is the one learned fact here that
  // silently shrinks what the model can see — so it is the LAST thing that
  // should survive an owner asking for a re-probe.
  contextBounds.delete(key);
  tokenRatios.delete(key);
  // ⚠ `imageSeen` is deliberately KEPT — see "Picture input" above: a proof is
  // overturned by a picture check's verdict, never by the start of a probe.
  // ⚠ ANNOUNCE THE FORGETTING TOO, or the clear lasts only until the next
  // boot. Storage is written from `snapshotEndpointCapabilities()`, and a
  // fully-forgotten fingerprint drops out of that snapshot — but only if
  // something triggers the write. Without this, Test connection would appear
  // to overturn a stale verdict, and hydration would hand it straight back on
  // the next restart. The room an endpoint needed and the window a refusal stated ride it as `false`: storage writes
  // them only from an announcement that carries them (2026-12-20).
  announce(key, { output_room: false, context_window: false });
};

/** One endpoint's learned capabilities, as persisted. Absent flags mean
 *  "supported" — the optimistic default, so a store that loses a row degrades
 *  to one extra probe rather than to a permanently crippled endpoint. */
export interface EndpointCapabilityNote {
  fingerprint: string;
  system_role_unsupported?: boolean;
  json_mode_unsupported?: boolean;
  /** A picture check's VERDICT, present only on the announcement that check
   *  made (and on hydrate / snapshot, where `true` is the stored proof).
   *
   *  ⛔ ABSENT MEANS "THIS NOTE SAYS NOTHING ABOUT PICTURES", NOT "CANNOT SEE".
   *  The other two flags can be written from the memory on every announcement
   *  because their default is the harmless one. This one cannot: after a boot
   *  that hydrated nothing (a locked store) the memory holds no proof, and the
   *  next system-role or JSON learning would otherwise write that emptiness
   *  over a proof the owner earned — a camera check that stops working because
   *  some other call hit a 400. */
  image_input_seen?: boolean;
  /** 2026-12-20 — the room beyond the plain cap this endpoint was seen to need (§ Room to think): `room` once a reply
   *  thought inside the plain cap or stopped at it, `window` once a call sent with room stopped there too. `false`
   *  forgets it (Test connection).
   *
   *  ⚠ Like `image_input_seen`, ABSENT MEANS "THIS NOTE SAYS NOTHING ABOUT ROOM": only an announcement about room
   *  carries it, so a system-role or JSON learning after a boot that hydrated nothing cannot erase what was stored.
   *  Losing it costs one call cut and asked again, so the stakes are lower than a picture proof's; the rule is the
   *  same because the write is. */
  output_room?: 'room' | 'window' | false;
  /** 2026-12-20 — the context window a refusal STATED for this endpoint, in its own tokens (`statedContextLimit`).
   *  A ceiling inferred from our own estimate of a refused prompt is not kept: it is in the estimator's units, and
   *  read after a restart, before the endpoint's token ratio is learned again, it would be taken as about twice the
   *  real window. Absent says nothing; `false` forgets it. */
  context_window?: number | false;
}

type LearnListener = (note: EndpointCapabilityNote) => void;
let onLearned: LearnListener | undefined;

/** Durability seam. `packages/` cannot import `backend/`, so this package owns
 *  the in-memory truth and the SERVER owns storage: it hydrates at boot and
 *  subscribes here to write through.
 *
 *  ⚠ The listener must never throw into the call path — a failed capability
 *  WRITE must not fail the LLM call that discovered it. Guarded below. */
export const onEndpointCapabilityLearned = (
  listener: LearnListener | undefined,
): void => {
  onLearned = listener;
};

const noteFor = (fingerprint: string): EndpointCapabilityNote => ({
  fingerprint,
  ...(unsupported.has(fingerprint) ? { system_role_unsupported: true } : {}),
  ...(jsonUnsupported.has(fingerprint) ? { json_mode_unsupported: true } : {}),
});

const announce = (
  fingerprint: string,
  verdict?: Pick<EndpointCapabilityNote, 'image_input_seen' | 'output_room' | 'context_window'>,
): void => {
  if (!onLearned) return;
  try {
    onLearned({ ...noteFor(fingerprint), ...verdict });
  } catch {
    // Persistence is an optimisation. Losing it costs one probe next boot;
    // letting it throw would fail a call that had already succeeded.
  }
};

/** Restore what a previous process learned. Called once at boot. */
export const hydrateEndpointCapabilities = (
  notes: readonly EndpointCapabilityNote[],
): void => {
  for (const note of notes) {
    if (note.system_role_unsupported === true) unsupported.add(note.fingerprint);
    if (note.json_mode_unsupported === true) jsonUnsupported.add(note.fingerprint);
    if (note.image_input_seen === true) imageSeen.add(note.fingerprint);
    // 2026-12-20 — the room an endpoint needed, and a window a refusal stated (§ Room to think).
    if (note.output_room === 'room' || note.output_room === 'window') roomNeeded.add(note.fingerprint);
    if (note.output_room === 'window') windowRoomNeeded.add(note.fingerprint);
    if (typeof note.context_window === 'number' && Number.isSafeInteger(note.context_window) && note.context_window > 0) {
      const prev = contextBounds.get(note.fingerprint);
      if (prev?.refused === undefined || note.context_window < prev.refused) {
        contextBounds.set(note.fingerprint, { ...prev, refused: note.context_window, refusedFromEstimate: false });
      }
    }
  }
};

/** A window a refusal stated for this endpoint (`EndpointCapabilityNote.context_window`), or none. */
const statedWindowOf = (key: string): number | undefined => {
  const bounds = contextBounds.get(key);
  return bounds?.refused !== undefined && bounds.refusedFromEstimate !== true ? bounds.refused : undefined;
};

/** Everything currently known, for a caller that wants to prune or inspect. */
export const snapshotEndpointCapabilities = (): EndpointCapabilityNote[] => {
  const stated = [...contextBounds.keys()].filter((key) => statedWindowOf(key) !== undefined);
  const keys = new Set([...unsupported, ...jsonUnsupported, ...imageSeen, ...roomNeeded, ...stated]);
  return [...keys].map((key) => {
    const room = outputRoomOf(key);
    const window = statedWindowOf(key);
    return {
      ...noteFor(key),
      ...(imageSeen.has(key) ? { image_input_seen: true } : {}),
      ...(room !== undefined ? { output_room: room } : {}),
      ...(window !== undefined ? { context_window: window } : {}),
    };
  });
};

// ── Native JSON mode ────────────────────────────────────────────────
//
// ⚠ `supports_json` is owner/pool-DECLARED and defaults ON, so a slot whose
// endpoint does not implement `response_format` 400s on every call that wants
// JSON — which is nearly every call, since every contracted ai-* function
// returns JSON. The fallback for that has existed since D-137 and works, but it
// had NO MEMORY: it re-paid the rejected round-trip on EVERY call, forever,
// because nothing recorded the answer. Same shape as the system-role probe, so
// it gets the same treatment.

const jsonUnsupported = new Set<string>();

// A refused schema does not mean JSON-object mode, or every other schema, is
// unsupported. Keep this bounded, process-local optimization specific to the
// exact emitted schema. Changed host code naturally receives a fresh attempt;
// the ordinary endpoint forget/re-probe operation also clears it.
const schemaUnsupported = new Map<string, Set<string>>();
const schemaFingerprint = (schema: Record<string, unknown>): string =>
  createHash('sha256').update(JSON.stringify(schema)).digest('hex');
export const jsonSchemaUnsupported = (slot: LLMSlot, schema: Record<string, unknown>): boolean =>
  schemaUnsupported.get(endpointFingerprint(slot))?.has(schemaFingerprint(schema)) === true;
export const noteJsonSchemaUnsupported = (slot: LLMSlot, schema: Record<string, unknown>): void => {
  const key = endpointFingerprint(slot);
  const hashes = schemaUnsupported.get(key) ?? new Set<string>();
  hashes.add(schemaFingerprint(schema));
  if (hashes.size > 64) hashes.delete(hashes.values().next().value!);
  schemaUnsupported.set(key, hashes);
  if (schemaUnsupported.size > 64) schemaUnsupported.delete(schemaUnsupported.keys().next().value!);
};

/** Did this error come from the provider REJECTING the native JSON-mode param
 *  (`response_format` / `responseMimeType`), as opposed to a genuine failure?
 *
 *  Moved here from `executor.ts` so the two capability detectors sit together
 *  and share one discipline. Narrow on purpose: a false negative just means the
 *  (rare) opaque-message rejection surfaces once per call instead of being
 *  cached; a false positive would mask a real error.
 *
 *  ⛔ THE OLD ADVICE HERE WAS "the owner sets `supports_json:false`", AND IT
 *  WAS A TRAP. That field is a MATCH input — `match.ts:121` excludes such a
 *  source from every json call, which is every contracted ai-* function and all
 *  of chat — so following it would take a slot that merely lacks the
 *  `response_format` param and make it unroutable, converting a graceful
 *  degradation into a total outage. Nothing in the UI can set it (there is no
 *  control), and nothing should: the fallback below plus the post-hoc parser
 *  already handle a missing native mode, and Test connection reports it. */
export const isJsonModeRejection = (e: unknown): boolean =>
  e instanceof LLMError
  && !e.retryable
  && e.code !== 'AI_TOKEN_BUDGET_EXCEEDED'
  && /response[_ ]?format|json[_ ]?object|responsemimetype|json mode|json_schema/i.test(
    e.message,
  );

export const noteJsonModeUnsupported = (slot: LLMSlot): void => {
  const key = endpointFingerprint(slot);
  jsonUnsupported.add(key);
  announce(key);
};

export const jsonModeUnsupported = (slot: LLMSlot): boolean =>
  jsonUnsupported.has(endpointFingerprint(slot));

// ── Thinking switch (D-344) ─────────────────────────────────────────
//
// The owner's setting for a model's thinking goes out as its provider's switch
// (`thinking-switch.ts`), chosen by the host for an OpenAI-compatible server: a
// guess for one it does not know. An endpoint that refuses it is retried once
// without it and remembered for the process, so a wrong guess costs one refused
// request. Not announced to storage: a restart re-pays one request, and a
// change of server software can make a refused switch good again.

const thinkingUnsupported = new Set<string>();

/** Did the provider REFUSE the thinking switch, as opposed to failing for another reason? Narrow as
 *  {@link isJsonModeRejection} is: a request-boundary refusal naming the switch's field. 2026-12-25 — never a reply
 *  that stopped at its limit: Recued's own words for one, "the model spent its whole output limit reasoning", name the
 *  field too, so a call sent with the owner's On was asked again without it, and the setting dropped until a restart. */
export const isThinkingSwitchRejection = (e: unknown): boolean =>
  e instanceof LLMError
  && !e.retryable
  && e.details?.finish_reason !== 'length'
  && e.code !== 'AI_TOKEN_BUDGET_EXCEEDED'
  && THINKING_SWITCH_FIELDS.test(e.message);

export const noteThinkingSwitchUnsupported = (slot: LLMSlot): void => {
  thinkingUnsupported.add(endpointFingerprint(slot));
};

export const thinkingSwitchUnsupported = (slot: LLMSlot): boolean =>
  thinkingUnsupported.has(endpointFingerprint(slot));

// ── Which way of sending the thinking setting an endpoint takes ─────
//
// A provider can have several ways to say one setting, and its models take
// different ones (`thinkingStepCount`, `thinking-switch.ts`): OpenAI's "off"
// efforts; Claude's `disabled` / `between_tools` / lowest effort for off, and
// `adaptive` / a token budget for on. An endpoint that refuses one is asked with
// the next; only a refusal of the PARAMETER (a model that does not reason) drops
// the switch at once. Remembered per direction for the process, like the switch
// itself, and forgotten by Test connection.

const thinkingStepRefusals = new Map<string, number>();
const thinkingStepKey = (slot: LLMSlot, thinking: boolean): string =>
  `${endpointFingerprint(slot)} ${thinking ? 'on' : 'off'}`;

/** Which way of sending this setting the endpoint has not refused yet (0 is the first). */
export const thinkingStep = (slot: LLMSlot, thinking: boolean): number =>
  thinkingStepRefusals.get(thinkingStepKey(slot, thinking)) ?? 0;

/** This endpoint refused the current way of sending the setting: ask with the next one. False when
 *  none is left, and the switch is then dropped. */
export const noteThinkingStepRefused = (slot: LLMSlot, thinking: boolean): boolean => {
  const key = thinkingStepKey(slot, thinking);
  const next = (thinkingStepRefusals.get(key) ?? 0) + 1;
  if (next >= thinkingStepCount(slot, thinking)) return false;
  thinkingStepRefusals.set(key, next);
  return true;
};

/** OpenAI names a parameter a model lacks "Unsupported parameter" ("'reasoning_effort' is not
 *  supported with this model") and a value it lacks "Unsupported value" ("'reasoning_effort' does not
 *  support 'none' with this model"). Another value can only cure the second. */
export const isUnsupportedParameterRejection = (e: unknown): boolean =>
  e instanceof LLMError && /unsupported parameter/i.test(e.message);

// ── Room to think (2026-12-19) ──────────────────────────────────────
//
// DeepSeek and OpenAI count a model's thinking inside its `max_tokens`; DashScope does not. Recued's cap
// (`computeMaxTokens`: 4,000 fast, 8,000 otherwise) was sized for an answer, so a model thinking there could spend all
// of it before it wrote one: deepseek-flash, which thinks by default, left 2 mornings in 12 without suggestions on a
// story drive, and with a 32,000 cap its morning call took 1,817 to 6,085 tokens, 1,255 to 4,182 of them thinking.
// The owner (2026-12-19): "supposingly DeepSeek flash is stronger than qwen 3.7 plus and if it is not working
// properly, meaning we have an implementation gap". An endpoint SEEN thinking — a reply that counted reasoning tokens,
// or one that stopped at its cap with no answer — gets `THINKING_OUTPUT_ALLOWANCE` from its next call
// (`outputAllowance`), and the call itself, cut short there by its thinking, is asked once more with it
// (`completeWithFallbacks`, 2026-12-19: before, the first morning after a start lost its suggestions to that cut).
// Nothing is sent the owner did not choose (D-344): the cap is Recued's own number. An endpoint that refuses the larger cap gets the plain one again, once and for good
// (`completeWithFallbacks`); the refusal comes before any answer, so it bills nothing. Refusals are process-lifetime,
// as the switch's are; what an endpoint was seen to NEED is kept across restarts (below). All of it is forgotten by
// Test connection.
//
// 2026-12-20 (the owner: "since there's a window now, we can give it its best or appropriate when known?", then
// "build") — three changes, each a step up only on evidence, so an endpoint that never needed more is sent exactly
// what it was before:
//   · ANY reply stopped at the plain cap gets room, not only one that counted thinking: a provider that reports no
//     thinking count (or a model that writes its thinking into the answer) had its answer cut, unretried, forever.
//   · THE WINDOW'S ROOM. An endpoint whose 16,000 was not enough either (a call sent with room stopped at its cap
//     there) is sent what the prompt leaves in its KNOWN window (`knownContextWindow`: typed, or stated by a refusal),
//     up to `WINDOW_ROOM_CEILING` and never above the model's own maximum. Not the window's room for every call:
//     OpenAI and Anthropic count the cap a call asks for against per-minute limits when it starts, so a large cap
//     sent to a model with short answers could fail calls that fit today. A window-sized cap refused, or rate
//     limited, steps back to 16,000 and is not offered again.
//   · KEPT ACROSS RESTARTS: the room an endpoint needed (`output_room`) and a window a refusal stated
//     (`context_window`), stored on the source as the other detected facts are (`EndpointCapabilityNote`). Before,
//     every restart re-learned room by losing (then re-asking) the first call that thought at length.
const roomNeeded = new Set<string>();
const roomRefused = new Set<string>();
const windowRoomNeeded = new Set<string>();
const windowRoomRefused = new Set<string>();

/** The room this endpoint was seen to need, as stored: `window` once 16,000 was not enough, `room` once the plain cap
 *  was not, none before. */
const outputRoomOf = (key: string): 'room' | 'window' | undefined =>
  windowRoomNeeded.has(key) ? 'window' : roomNeeded.has(key) ? 'room' : undefined;

/** This endpoint's model thought inside a call, or a reply stopped at the plain cap: room from its next one. */
export const noteRoomNeeded = (slot: LLMSlot): void => {
  const key = endpointFingerprint(slot);
  if (roomNeeded.has(key)) return;
  roomNeeded.add(key);
  announce(key, { output_room: outputRoomOf(key) });
};

/** This endpoint refused the larger cap: the plain one from now on. */
export const noteRoomRefused = (slot: LLMSlot): void => {
  roomRefused.add(endpointFingerprint(slot));
};

/** Whether this endpoint's calls get room to think. */
export const roomFor = (slot: LLMSlot): boolean => {
  const key = endpointFingerprint(slot);
  return roomNeeded.has(key) && !roomRefused.has(key);
};

/** 2026-12-20 — a call this endpoint was sent with room stopped at its cap there too: the window's room from its next
 *  one, whenever its window is known. */
export const noteWindowRoomNeeded = (slot: LLMSlot): void => {
  const key = endpointFingerprint(slot);
  if (windowRoomNeeded.has(key)) return;
  roomNeeded.add(key);
  windowRoomNeeded.add(key);
  announce(key, { output_room: 'window' });
};

/** 2026-12-20 — this endpoint refused a cap sized by its window, or rate limited it: room as before from now on. */
export const noteWindowRoomRefused = (slot: LLMSlot): void => {
  windowRoomRefused.add(endpointFingerprint(slot));
};

/** 2026-12-20 — whether this endpoint's calls are sized by what the prompt leaves in its window (`windowRoom`). */
export const windowRoomFor = (slot: LLMSlot): boolean => {
  const key = endpointFingerprint(slot);
  return roomFor(slot) && windowRoomNeeded.has(key) && !windowRoomRefused.has(key);
};

/** A refusal of the cap itself: a model's own maximum ("max_tokens is too large", "Range of max_tokens should be [1,
 *  8192]", "max_completion_tokens …") or a window it overflows (`AI_TOKEN_BUDGET_EXCEEDED`, "maximum context length …
 *  you requested … in the completion"). Only read for a call that carried room, which nothing else could have caused. */
export const isOutputCapRejection = (e: unknown): boolean =>
  e instanceof LLMError && !e.retryable
  && (e.code === 'AI_TOKEN_BUDGET_EXCEEDED' || /max_(?:completion_)?tokens|max(?:imum)?[ _]output[ _]tokens/i.test(e.message));

/** 2026-12-20 — a rate limit (429). Read only for a call sent with the window's room: a provider that counts the cap a
 *  call asks for against its per-minute limit refuses one too large for it this way ("Request too large … tokens per
 *  min"), and no other answer says so. */
export const isRateLimitRejection = (e: unknown): boolean =>
  e instanceof LLMError && e.details?.status === 429;

// ── A model the provider does not have ──────────────────────────────
//
// Not a capability: nothing is remembered. The provider is the only one that
// knows which models it serves, and it says so at call time. A retired model
// is refused before its announced date (`gemini-2.5-flash` answered 404 "no
// longer available to new users" on 2026-11-16, two weeks before it), so no
// list Recued kept could be trusted; it reads the refusal instead, the same way
// for Test connection and for a real call.

/** A 400 that some servers use instead of a 404, naming the model as missing.
 *  ⚠ The bounded `[^.]{0,40}?` gap is load-bearing: the model's ID sits between
 *  the word and the verdict ("model 'llama-9' does not exist"), so a pattern
 *  demanding they be adjacent matches none of these. Bounded so it cannot reach
 *  across a sentence and pair "model" with a later clause. */
const MODEL_MISSING_RE = new RegExp(
  [
    'model[_ -]?not[_ -]?found',
    'model_decommissioned',
    '(?:unknown|invalid|unsupported)[_ -]model',
    // OpenRouter: "x is not a valid model ID".
    'not a valid model',
    'model[^.]{0,40}?(?:does not exist|not found|is not (?:a )?valid|is invalid'
      // Groq: "The model `x` has been decommissioned and is no longer supported."
      + '|has been decommissioned|is decommissioned|is no longer (?:available|supported))',
  ].join('|'),
  'i',
);

/** Did the provider say it has no such model, whether retired, renamed or never there? A 404 that
 *  names a model (OpenAI, Anthropic, Google and Ollama all answer a missing one so), or a 400 in the
 *  words several OpenAI-compatible servers use instead. A 404 that names no model is more likely a
 *  wrong address than a missing model, and is not taken for one. */
export const isModelMissingRejection = (e: unknown): boolean => {
  if (!(e instanceof LLMError) || e.retryable || e.code !== 'AI_LLM_UNAVAILABLE') return false;
  const status = typeof e.details?.status === 'number' ? e.details.status : undefined;
  if (status === 404) return /model/i.test(e.message);
  return status === 400 && MODEL_MISSING_RE.test(e.message);
};

// ── Context window ──────────────────────────────────────────────────
//
// ⛔⛔ THE THIRD CAPABILITY, AND THE SAME PROBLEM A THIRD TIME. `slot
// .context_window_tokens` is OWNER-TYPED ONLY — a census of the tree
// (2026-09-03) found it read in `llm-config.ts` and written back from settings,
// and supplied by NOTHING else: no model table, no probe, no default. Two
// surfaces then diverge on the absence, and BOTH are wrong:
//
//   · chat  — `input_token_budget` is undefined, `promptFits` short-circuits
//             to true, and every trim in `chat-turn-executor.ts` is inert.
//             That is why the tail-eviction loop carries the comment "Normal
//             chat never enters this branch", why a 113,616-token request went
//             out and was accepted, and why `ChatContextLength` appears ZERO
//             times in 1,546 stored bench reports. The guard is correct and
//             starved of its one input.
//   · gateway — `resolveRouteContextBudget` REFUSES the call outright with
//             `llm_gateway_context_window_not_configured`.
//
// 🔑 A STATIC `model -> window` MAP CANNOT FIX THAT, for the reason this whole
// module exists: one adapter serves every openai-compatible server (its own
// comment names Together, Groq, Ollama, vLLM) and `base_url` overrides the
// endpoint, so the reachable set is open and the windows are often unpublished.
// The endpoint is the only authority on its own limit — so learn it here,
// beside the two capabilities already learned exactly this way.
//
// The record is two numbers, and BOTH are needed:
//   · floor (`accepted`) — the largest input this endpoint has ACCEPTED. Free:
//                          every success already reports `usage.input_tokens`.
//   · ceiling (`refused`) — learned from one context-length refusal.
//
// ⚠ Nothing is learned until one exists, so an endpoint that has never refused
// behaves byte-identically to today.

interface ContextBounds {
  /** Largest input observed to SUCCEED: a refusal under it is not a ceiling (see {@link noteContextRefused}). */
  accepted?: number;
  /** 2026-12-21 — the accepted inputs the provider counted, as a staircase ({@link withCountedInput}), so a budget can
   *  take the largest that fit a room ({@link provenAcceptedInputWithin}). */
  countedInputs?: readonly CountedInput[];
  /** 2026-12-21 — the largest accepted input the provider did not count. */
  uncountedInput?: number;
  /** Total context ceiling, learned from a refusal. */
  refused?: number;
  /** The ceiling came from our own estimate of the refused prompt, not from a limit the provider stated, so it is in
   *  the estimator's units rather than the provider's tokens (see {@link knownContextWindow}). */
  refusedFromEstimate?: boolean;
  /** 2026-12-21 — the smallest input refused for its size, at our estimate, whatever the refusal taught about the
   *  window. The room a counted input leaves is credited only while nothing that size or smaller has been refused
   *  ({@link provenRoomWithin}). */
  overfilled?: number;
}

const contextBounds = new Map<string, ContextBounds>();

// 2026-11-20 (the owner: "go ahead", the estimate) — how many of our estimated tokens one of the provider's is.
//   `estimateConservativeMessagesTokens` counts two bytes a token; the JSON chat sends ran 3.7–4.4 bytes a provider
//   token on browser task P, so a P request the provider counted at 97,300 tokens was estimated at 179,100. Against a
//   window in the provider's tokens (one the owner typed, or one a refusal stated) every trim and fold fired at about
//   half the real size. The ratio is learned from the endpoint's own successful calls: estimate ÷ the provider's input
//   tokens (cache reads and writes included). The SMALLEST seen is kept, because a smaller ratio only ever shrinks the
//   budget; a large one could only come from a provider under-reporting, and is never trusted over a smaller one.
interface TokenRatio { min: number; samples: number }
const tokenRatios = new Map<string, TokenRatio>();
/** Calls an endpoint must have answered before its ratio is used. */
export const TOKEN_RATIO_MIN_SAMPLES = 3;
/** The ratio is held to this range: content that tokenizes denser than half a byte a token, or looser than six, is not
 *  what an estimate of chat can be calibrated on. */
export const TOKEN_RATIO_RANGE = { min: 0.5, max: 3 } as const;

/** Record one successful call: our estimate of its prompt, and the provider's count of the same prompt. */
export const noteTokenRatio = (slot: LLMSlot, estimatedTokens: number, providerInputTokens: number | undefined): void => {
  if (!Number.isSafeInteger(estimatedTokens) || estimatedTokens <= 0) return;
  if (providerInputTokens === undefined || !Number.isFinite(providerInputTokens) || providerInputTokens <= 0) return;
  const ratio = estimatedTokens / providerInputTokens;
  const key = endpointFingerprint(slot);
  const prev = tokenRatios.get(key);
  tokenRatios.set(key, { min: prev === undefined ? ratio : Math.min(prev.min, ratio), samples: (prev?.samples ?? 0) + 1 });
};

/** Our estimated tokens per provider token at this endpoint, once it has answered enough calls; otherwise none. */
export const estimateTokenRatio = (slot: LLMSlot): number | undefined => {
  const seen = tokenRatios.get(endpointFingerprint(slot));
  if (seen === undefined || seen.samples < TOKEN_RATIO_MIN_SAMPLES) return undefined;
  return Math.min(TOKEN_RATIO_RANGE.max, Math.max(TOKEN_RATIO_RANGE.min, seen.min));
};

/** The ratio safe for every candidate: the smallest, and none unless every candidate has one (a candidate not yet
 *  calibrated could win the draw, and must not be budgeted on another endpoint's ratio). */
export const minEstimateTokenRatio = (slots: readonly LLMSlot[]): number | undefined => {
  let min: number | undefined;
  for (const slot of slots) {
    const ratio = estimateTokenRatio(slot);
    if (ratio === undefined) return undefined;
    min = min === undefined ? ratio : Math.min(min, ratio);
  }
  return min;
};

/** Did the provider refuse because the INPUT was too large?
 *
 *  ⛔ DO NOT RE-DERIVE THIS FROM THE MESSAGE TEXT. `classifyProviderError`
 *  already made this call at the HTTP boundary, where it had the STATUS CODE
 *  (413, or `PROVIDER_CONTEXT_OVERFLOW_RE` against the body) — strictly more
 *  evidence than a second regex over the rendered message would have. A
 *  parallel classifier here would drift from that one and disagree with it.
 *
 *  ⛔ AND IT MUST NOT BE RETRYABLE. Auth, quota, 429 and 5xx are all built as
 *  `retryable`, and a 429 body routinely says "too many tokens" — learning a
 *  ceiling from a rate limit would cap the endpoint at whatever happened to be
 *  in flight when the owner hit their quota. The retryable flag is the guard,
 *  and it is set by the same function that recognised the overflow. */
export const isContextOverflowRejection = (e: unknown): boolean =>
  e instanceof LLMError && !e.retryable && e.code === 'AI_TOKEN_BUDGET_EXCEEDED';

/** An accepted input: our estimate of it, and the provider's count of it. */
interface CountedInput { readonly estimate: number; readonly provider: number }

/** How many counted inputs an endpoint keeps. */
const COUNTED_INPUTS_KEPT = 64;

/** Add an accepted input to the staircase: sorted by the provider's count, each estimate larger than every one before
 *  it, so the last entry at or under a count is the largest input that fit it. An input another beats (a larger
 *  estimate for no more of the provider's tokens) adds nothing.
 *
 *  ⛔ PAST THE CAP, DROP THE STEP THAT ADDS LEAST, NOT THE SMALLEST INPUT. While the provider's count tracks our
 *  estimate, no input beats another and every call stays; keeping only the largest would drop the small ones that
 *  fit, and a long session whose largest packets overfilled the room would lose its floor. A dropped step leaves the
 *  rooms it answered the step before it: a lower floor, never a higher one. */
const withCountedInput = (kept: readonly CountedInput[], entry: CountedInput): readonly CountedInput[] => {
  if (kept.some((other) => other.provider <= entry.provider && other.estimate >= entry.estimate)) return kept;
  const next = [...kept.filter((other) => !(other.provider >= entry.provider && other.estimate <= entry.estimate)), entry]
    .sort((a, b) => a.provider - b.provider);
  if (next.length <= COUNTED_INPUTS_KEPT) return next;
  const step = (i: number): number => next[i]!.estimate - (i > 0 ? next[i - 1]!.estimate : 0);
  let drop = 0;
  for (let i = 1; i < next.length; i += 1) if (step(i) < step(drop)) drop = i;
  return next.filter((_, i) => i !== drop);
};

/** Raise the proven floor from a successful call: our estimate of its input, and the provider's count of it when the
 *  provider gave one (`usage.input_tokens`). */
export const noteContextAccepted = (slot: LLMSlot, inputTokens: number, providerInputTokens?: number): void => {
  if (!Number.isSafeInteger(inputTokens) || inputTokens <= 0) return;
  const key = endpointFingerprint(slot);
  const prev = contextBounds.get(key);
  const next: ContextBounds = { ...prev, accepted: Math.max(prev?.accepted ?? 0, inputTokens) };
  if (providerInputTokens !== undefined && Number.isFinite(providerInputTokens) && providerInputTokens > 0) {
    next.countedInputs = withCountedInput(prev?.countedInputs ?? [], { estimate: inputTokens, provider: providerInputTokens });
  } else if ((prev?.uncountedInput ?? 0) < inputTokens) {
    next.uncountedInput = inputTokens;
  }
  contextBounds.set(key, next);
};

/** Learn the ceiling from a refusal.
 *
 *  ⛔⛔ A CEILING AT OR BELOW A PROVEN FLOOR IS WRONG AND IS DISCARDED, AND
 *  THIS GUARD IS THE WHOLE SAFETY ARGUMENT FOR LEARNING A NUMBER AT ALL. The
 *  failure being fenced against is not "we fail to learn a limit" — it is
 *  learning a WRONG one: a low ceiling caches, and the endpoint is over-trimmed
 *  forever, silently, in the direction that LOSES context. That is worse than
 *  the problem being solved.
 *
 *  If the candidate sits under an input this endpoint has already accepted, the
 *  observation contradicts reality — a shared key routing elsewhere, a changed
 *  model behind one name, a stated number that is not the window. The floor is
 *  EVIDENCE; the candidate is INFERENCE; evidence wins.
 *
 *  ⚠ `attemptedInputTokens` is our own conservative ESTIMATE, not the
 *  provider's count (a refused call reports no usage). It is therefore an upper
 *  bound on nothing — it is only ever used to say "at least this much was too
 *  much", which is why it becomes the ceiling rather than being trusted as one. */
/** The provider's own ceiling, when it names one.
 *
 *  ⛔⛔ WITHOUT THIS THE FIRST BOUND IS USELESSLY LOOSE, AND THAT IS NOT A
 *  ROUNDING ERROR — IT IS THE DIFFERENCE BETWEEN CONVERGING IN ONE TURN AND
 *  CONVERGING IN SEVERAL VISIBLE FAILURES. The fallback ceiling is our estimate
 *  of the prompt that was just refused, which is an upper bound on nothing
 *  useful: send 500,000 tokens at an 8,192-token endpoint and the learned
 *  ceiling is ~500,000, the next budget is still vastly over, and the turn
 *  fails again. Each failure only ratchets down by however much the trim
 *  happened to remove. The provider states the real number in the same body
 *  `PROVIDER_CONTEXT_OVERFLOW_RE` already matched — taking it makes the very
 *  next turn fit.
 *
 *  ⚠ BOTH UNITS ARE NOW TOKENS, and that was not always true. This figure is
 *  the provider's own token count; the fallback below is
 *  `estimateConservativeMessagesTokens`, which returned one token per UTF-8
 *  BYTE until the divisor was fixed. While it did, the floor guard compared two
 *  scales — an inflated proven-accepted floor could veto a TRUE stated limit
 *  (accept 54,000 byte-units on a call the provider counted at ~13,500, then
 *  discard a genuine 32,768 as "below the floor"). Keep both sides in the
 *  estimator's tokens; a future exact tokenizer replaces the estimate without
 *  reopening this.
 *
 *  ⛔ THE SMALLEST PLAUSIBLE NUMBER WINS, because these messages carry two
 *  ("maximum context length is 128000 tokens, however you requested 130000")
 *  and the limit is never the larger. Anything under 1,000 is discarded as a
 *  model name, an error code, or a status. */
const statedContextLimit = (error: unknown): number | undefined => {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (text.length === 0) return undefined;
  // ⛔⛔ ADJACENCY IS THE WHOLE GUARD — A BARE DIGIT SCAN IS ACTIVELY UNSAFE.
  //   "gpt-4o-2024-08-06: maximum context length is 128000 tokens" contains
  //   `2024`, which passes any plausible magnitude filter and is SMALLER than
  //   the real limit, so a smallest-wins rule would cache a 2,024-token ceiling
  //   and over-trim that endpoint permanently. Model names carry dates and
  //   version numbers; what they never carry is a following "tokens". Both
  //   first-party phrasings put the figure immediately before `tokens` or
  //   `maximum`, so require that.
  const numbers = [...text.matchAll(/(\d[\d,_]{2,})\s*(?:tokens?\b|maximum\b)/gu)]
    .map((m) => Number(m[1]!.replace(/[,_]/gu, '')))
    // ⚠ The magnitude floor is belt-and-braces and is NOT load-bearing today:
    // mutation testing (2026-09-03) shows removing it leaves every test green,
    // because the adjacency requirement above already excludes the cases it was
    // written for. It stays because the direction it guards is the unrecoverable
    // one — a sub-1,000 ceiling would silently cripple an endpoint — but it is
    // recorded here as unexercised rather than presented as verified.
    .filter((n) => Number.isSafeInteger(n) && n >= 1_000);
  return numbers.length > 0 ? Math.min(...numbers) : undefined;
};

export const noteContextRefused = (
  slot: LLMSlot,
  attemptedInputTokens: number | undefined,
  error?: unknown,
): void => {
  const key = endpointFingerprint(slot);
  // 2026-12-21 (the owner: "Ratio fix, then A/B") — the input refused is too much for this endpoint, whether or not the
  //   guard below learns a window from it: a limit the provider states in its tokens can sit under a floor kept at our
  //   estimate (about 2.1 estimated tokens a provider token on qwen3.7-plus) and be discarded. Kept so the room a counted
  //   input leaves is withdrawn once something that size was refused (`provenRoomWithin`).
  if (attemptedInputTokens !== undefined && Number.isSafeInteger(attemptedInputTokens) && attemptedInputTokens > 0) {
    const before = contextBounds.get(key);
    if (before?.overfilled === undefined || attemptedInputTokens < before.overfilled) {
      contextBounds.set(key, { ...before, overfilled: attemptedInputTokens });
    }
  }
  const stated = statedContextLimit(error);
  const candidate = stated
    ?? (Number.isSafeInteger(attemptedInputTokens ?? NaN) ? attemptedInputTokens : undefined);
  if (candidate === undefined || candidate <= 0) return;
  const prev = contextBounds.get(key);
  const floor = prev?.accepted;
  // ⚠ BOTH SIDES ARE TOKENS. That is load-bearing and was not always true:
  //   while the estimator returned one token per UTF-8 byte, the floor was
  //   ~3x inflated and could veto a genuine provider-stated ceiling that sat
  //   below it. If the estimate ever drifts from the provider's scale again,
  //   this guard silently stops learning rather than announcing anything.
  //   Failing to learn is recoverable on the next refusal; a wrong bound is
  //   not, which is why the guard errs this way and not the other.
  if (floor !== undefined && candidate <= floor) return;
  // A second, smaller refusal is better evidence than the first — keep the
  // lowest ceiling seen, since everything above it is known to fail too.
  if (prev?.refused !== undefined && prev.refused <= candidate) return;
  contextBounds.set(key, { ...prev, refused: candidate, refusedFromEstimate: stated === undefined });
  // 2026-12-20 — a window the provider stated is kept across restarts (`EndpointCapabilityNote.context_window`).
  if (stated !== undefined) announce(key, { context_window: candidate });
};

/** The learned context window for this endpoint, or `undefined`.
 *
 *  ⛔ A FLOOR ALONE IS NOT A CEILING, and returns nothing. Knowing 113,616
 *  tokens were accepted proves nothing about where the limit is, and trimming
 *  on that guess would discard context that fits. Only a refusal bounds the
 *  window from above, which is why the error path is the one that teaches. */
export const learnedContextWindow = (slot: LLMSlot): number | undefined =>
  contextBounds.get(endpointFingerprint(slot))?.refused;

/** The largest input this endpoint is KNOWN to accept: a refusal under it is not a ceiling. */
export const provenAcceptedInput = (slot: LLMSlot): number | undefined =>
  contextBounds.get(endpointFingerprint(slot))?.accepted;

/** 2026-12-21 (the owner: "do step 1") — the largest input this endpoint accepted that left a room free: one the
 *  provider counted at `providerTokens` or fewer, or one it did not count (taken at our estimate, as before).
 *
 *  ⛔ ACCEPTED IS NOT FITTED. An input the provider takes can still fill the room kept for the reply, and a budget
 *  floored on it fills that room on every later call. On the bench's 64,000 window, packets the provider took past
 *  the window (its real one is larger) floored 43 of 302 budgets at 136,734–158,575 estimated tokens. */
export const provenAcceptedInputWithin = (slot: LLMSlot, providerTokens: number): number | undefined => {
  const bounds = contextBounds.get(endpointFingerprint(slot));
  let counted: number | undefined;
  for (const entry of bounds?.countedInputs ?? []) {
    if (entry.provider > providerTokens) break;
    counted = entry.estimate;
  }
  const uncounted = bounds?.uncountedInput;
  return counted === undefined ? uncounted : uncounted === undefined ? counted : Math.max(counted, uncounted);
};

/** The window to budget against when ANY of `slots` might serve the turn.
 *
 *  ⛔⛔ WHY A MINIMUM, AND WHY THIS FUNCTION EXISTS AT ALL. The obvious design —
 *  resolve the slot, then look up its window — CANNOT be done before the call:
 *  `matchLLM` picks among candidates using `deps.rng` and live quota state, so a
 *  pre-call match is a DIFFERENT DRAW from the one the call will make. Budgeting
 *  to a slot that then loses the draw is not a smaller bug than not budgeting;
 *  it is a prompt trimmed to the wrong endpoint's limit.
 *
 *  So the budget is taken over the whole candidate set, and the only figure that
 *  is safe for every possible draw is the smallest known one.
 *
 *  ⚠ THIS IS A BOUND, NOT A GUARANTEE, AND THE GAP IS NAMED ON PURPOSE. A
 *  candidate with NO learned window contributes nothing to the minimum, so if it
 *  wins the draw and its true window is smaller, the prompt can still overflow —
 *  and it then teaches its own bound, which is exactly the intended path. What
 *  this rules out is the silent case: once ANY candidate is known to be small,
 *  no turn is composed as though every candidate were large. */
export const minLearnedContextWindow = (
  slots: readonly LLMSlot[],
): number | undefined => {
  let min: number | undefined;
  for (const slot of slots) {
    const learned = learnedContextWindow(slot);
    if (learned === undefined) continue;
    if (min === undefined || learned < min) min = learned;
  }
  return min;
};

/** 2026-11-20 (the owner: "on the slot that knows the limit (from the api or hit the limit before) we use that") —
 *  the window a slot is KNOWN to have: the one its owner typed (`context_window_tokens`, Settings → AI models or
 *  `RECUED_LLM_CONTEXT_WINDOW_TOKENS`), or one a refusal taught, whichever is smaller. A refusal under a typed window
 *  says the typed one is too high; a typed one under a learned ceiling is the owner's own limit. */
export const knownContextWindow = (slot: LLMSlot): number | undefined => {
  const declared = slot.context_window_tokens !== undefined && Number.isSafeInteger(slot.context_window_tokens)
    && slot.context_window_tokens > 0 ? slot.context_window_tokens : undefined;
  // A ceiling learned from our own estimate is in the estimator's units: in the provider's tokens it is that ÷ the
  // endpoint's ratio, once one is known (the budget scales back by the ratio, so it lands where it was learned).
  const bounds = contextBounds.get(endpointFingerprint(slot));
  const ratio = bounds?.refusedFromEstimate === true ? estimateTokenRatio(slot) : undefined;
  const learned = bounds?.refused === undefined ? undefined
    : ratio === undefined ? bounds.refused : Math.floor(bounds.refused / ratio);
  return declared === undefined ? learned : learned === undefined ? declared : Math.min(declared, learned);
};

/** {@link minLearnedContextWindow} over {@link knownContextWindow}: the smallest window any candidate is known to
 *  have, declared or learned. A candidate with neither contributes nothing, as before. */
export const minKnownContextWindow = (
  slots: readonly LLMSlot[],
): number | undefined => {
  let min: number | undefined;
  for (const slot of slots) {
    const known = knownContextWindow(slot);
    if (known === undefined) continue;
    if (min === undefined || known < min) min = known;
  }
  return min;
};

/** The floor a computed budget must never fall below, over the same candidate set: the MAXIMUM input some candidate
 *  accepted and left `providerTokens` free for ({@link provenAcceptedInputWithin}). Trimming below a size some candidate
 *  has already swallowed would discard context that demonstrably fits. */
export const maxProvenAcceptedInputWithin = (
  slots: readonly LLMSlot[],
  providerTokens: number,
): number | undefined => {
  let max: number | undefined;
  for (const slot of slots) {
    const proven = provenAcceptedInputWithin(slot, providerTokens);
    if (proven === undefined) continue;
    if (max === undefined || proven > max) max = proven;
  }
  return max;
};

/** 2026-12-21 (the owner: "Ratio fix, then A/B") — the room a main packet may fill: the largest input the provider
 *  counted within `providerTokens`, plus the room that input left, one estimated token a provider token; or, as before,
 *  the largest input it did not count. Never less than {@link provenAcceptedInputWithin}.
 *
 *  ⛔⛔ THE ROOM'S REST IS COUNTED AT ONE, NOT AT A RATIO ANY CALL HAS SHOWN. Taken in one minimum, the fold calls'
 *  ratio (1.64–1.68 on browser task P at 64,000) set a main call's room, and its budget fell to the floor: the largest
 *  packet sent so far. A main call then left a median 7,776 of the room's provider tokens unused, and the page just
 *  read went out as a 2,048-character preview in 292 of 376 main calls with a counted input under them (the 12-20 and
 *  12-21 studies; this room would have held it whole in 276). The main calls' own ratio (about 2.1–2.2) is no fix: a packet grows by results,
 *  which count lower, so that room overshot in 270 of 303 calls replayed. The content added from one main call to the
 *  next counted 1.14 estimated tokens a provider token at the lowest on steps of 1,000 or more, and 1.47 on steps of
 *  4,000 or more; one is the unit every budget used before a ratio was known.
 *
 *  ⛔ A REFUSAL AT OR UNDER THE CREDITED ROOM WITHDRAWS IT, back to the input the provider counted: a mix the content
 *  counts denser than that can still overshoot a window the endpoint enforces, and the refused call is then tried once
 *  more under the smaller budget (`chat-turn-executor.ts`). One above it says nothing about the room and keeps it. */
export const provenRoomWithin = (slot: LLMSlot, providerTokens: number): number | undefined => {
  const bounds = contextBounds.get(endpointFingerprint(slot));
  let anchor: CountedInput | undefined;
  for (const entry of bounds?.countedInputs ?? []) {
    if (entry.provider > providerTokens) break;
    anchor = entry;
  }
  const credited = anchor === undefined ? undefined : anchor.estimate + (providerTokens - anchor.provider);
  const room = anchor === undefined || credited === undefined ? undefined
    : bounds?.overfilled !== undefined && bounds.overfilled <= credited ? anchor.estimate : credited;
  const uncounted = bounds?.uncountedInput;
  return room === undefined ? uncounted : uncounted === undefined ? room : Math.max(room, uncounted);
};

/** {@link provenRoomWithin} over the same candidate set as {@link maxProvenAcceptedInputWithin}: the MAXIMUM. */
export const maxProvenRoomWithin = (
  slots: readonly LLMSlot[],
  providerTokens: number,
): number | undefined => {
  let max: number | undefined;
  for (const slot of slots) {
    const room = provenRoomWithin(slot, providerTokens);
    if (room === undefined) continue;
    if (max === undefined || room > max) max = room;
  }
  return max;
};

/** The largest input any of `slots` accepted, fitted or not ({@link provenAcceptedInput}). */
export const maxProvenAcceptedInput = (
  slots: readonly LLMSlot[],
): number | undefined => {
  let max: number | undefined;
  for (const slot of slots) {
    const proven = provenAcceptedInput(slot);
    if (proven === undefined) continue;
    if (max === undefined || proven > max) max = proven;
  }
  return max;
};

export const hasSystemMessage = (messages: readonly LLMMessage[]): boolean =>
  messages.some((m) => m.role === 'system');

/** Read one message's text whether it carries `content_parts` or plain
 *  `content`. A system turn is plain text in every path we build today; this
 *  stays total anyway rather than silently dropping a parts-carrying one. */
const messageText = (m: LLMMessage): string =>
  m.content_parts && m.content_parts.length > 0
    ? joinTextParts(m.content_parts)
    : m.content;

/** Fold every `system` message into the FIRST user turn and drop them.
 *
 *  ⚠ MERGE, not relabel. Rewriting `role:'system'` → `role:'user'` in place
 *  leaves two consecutive user turns, and a chunk of the same endpoints that
 *  refuse a system role ALSO require strict user/assistant alternation — the
 *  "fix" would trade one 400 for another. Merging cannot produce that.
 *
 *  Order is preserved, and multiple system messages join in wire order (the
 *  gateway forwards the caller's own system messages alongside Recued's, and
 *  under a refusal ALL of them have to move or the request still fails).
 *
 *  ⚠ `content_parts`: the merged text is prepended as a new text part AND to
 *  `content`, so an adapter reading either sees it. This shifts the D-164
 *  cache breakpoint off the catalog prefix — which is inert here, because
 *  `cache_breakpoint` is honoured only by the Anthropic adapter and Anthropic
 *  promotes system messages rather than refusing them, so this path never runs
 *  against an explicit-caching provider. */
/*  D-116 AND THIS MERGE — checked, and it holds.
 *
 *  The contracted instruction/data shape puts the instruction half in a system
 *  message and fences the data between engine-private sentinels
 *  (`prompts.ts` → `D116_DELIMITER`). Merging moves the instruction half into
 *  the user turn, so it is worth stating why that does not dismantle the
 *  construction: THE SENTINEL IS THE TRUST BOUNDARY, NOT THE ROLE —
 *  `prompts.ts:238` says so where it refuses to let the owner's role knob touch
 *  this shape. The sentinel is high-entropy and engine-private, so data still
 *  cannot reconstruct it, and merging changes nothing about that.
 *
 *  🔑 And the alternative is not "keep the role separation" — it is NO CALL AT
 *  ALL. On an endpoint that refuses a system role there is no system channel to
 *  separate into; the instruction half travels as user text or it does not
 *  travel. Pinned by `demoteSystemMessages` + D-116 in the test file. */
export const demoteSystemMessages = (
  messages: readonly LLMMessage[],
): LLMMessage[] => {
  const systemText = messages
    .filter((m) => m.role === 'system')
    .map(messageText)
    .filter((t) => t.length > 0)
    .join('\n\n');
  const rest = messages.filter((m) => m.role !== 'system');
  if (systemText.length === 0) return [...rest];

  const target = rest.findIndex((m) => m.role === 'user');
  // No user turn to carry it (a system-only or assistant-led prompt) — the text
  // still has to reach the model, so it becomes the leading user turn itself.
  if (target < 0) return [{ role: 'user', content: systemText }, ...rest];

  return rest.map((m, i) => {
    if (i !== target) return m;
    const merged = `${systemText}\n\n${m.content}`;
    if (!m.content_parts || m.content_parts.length === 0) {
      return { ...m, content: merged };
    }
    const parts: ContentPart[] = [
      { type: 'text', text: `${systemText}\n\n` },
      ...m.content_parts,
    ];
    return { ...m, content: merged, content_parts: parts };
  });
};
