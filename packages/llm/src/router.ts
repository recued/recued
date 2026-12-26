import type { ModelHint } from '@recued/contracts';
import type { LLMConfig, LLMSlot } from './types.js';
import { LLMError } from './types.js';
import { estimateTokenRatio, knownContextWindow, roomFor } from './endpoint-capabilities.js';

/** Result of resolving a slot for a given model hint. */
export interface ResolvedSlot {
  slot: LLMSlot;
  /** Which slot was selected: 'slot_1' or 'slot_2'. Used for per-slot token tracking. */
  slot_key: 'slot_1' | 'slot_2';
  /** The hint we actually honored. May differ from requested when the user lacks slot_2. */
  resolved_hint: ModelHint;
  /** True when we fell back to slot_1 because slot_2 was missing. */
  used_fallback: boolean;
}

/** Select the appropriate slot for a model hint.
 *
 *  Resolution order (per decision made when building @recued/llm):
 *  - Default hint is `quality` — AI functions are Pro-gated, so primary usage
 *    weights quality over speed. Ingredient manifests can override via
 *    `input["llm.model_hint"] = "fast"` for genuinely high-volume ingredients.
 *  - `fast` → slot_1, fall back to slot_2
 *  - `quality` / `thinking` → slot_2, fall back to slot_1
 *  - `thinking` downgrades silently to `quality` when slot lacks `supports_thinking`
 *    (the engine logs this but does not fail).
 *
 *  Free/anonymous users who only have slot_1 get the same slot regardless of hint.
 *  This is intentional: hint is a Pro feature; free users have no choice to express.
 */
export const resolveSlot = (
  hint: ModelHint | undefined,
  config: LLMConfig,
): ResolvedSlot => {
  const resolved_hint: ModelHint = hint ?? 'quality';

  if (!config.slot_1 && !config.slot_2) {
    throw new LLMError(
      'AI_LLM_UNAVAILABLE',
      'No LLM slot configured. Configure at least one provider in Settings.',
    );
  }

  if (resolved_hint === 'fast') {
    const slot = config.slot_1 ?? config.slot_2;
    const slot_key = config.slot_1 ? 'slot_1' as const : 'slot_2' as const;
    return { slot: slot as LLMSlot, slot_key, resolved_hint, used_fallback: config.slot_1 == null };
  }

  // quality or thinking → prefer slot_2, fall back to slot_1
  const slot = config.slot_2 ?? config.slot_1;
  const slot_key = config.slot_2 ? 'slot_2' as const : 'slot_1' as const;
  return {
    slot: slot as LLMSlot,
    slot_key,
    resolved_hint,
    used_fallback: config.slot_2 == null,
  };
};

/** Clamp max_tokens to the slot's ceiling if declared, else use the requested value.
 *  `fast` requests get a smaller budget (4000) than `quality`/`thinking` (8000). */
export const computeMaxTokens = (hint: ModelHint, slot: LLMSlot): number => {
  const requested = hint === 'fast' ? 4000 : 8000;
  if (slot.max_output_tokens == null) return requested;
  return Math.min(requested, slot.max_output_tokens);
};

/** 2026-12-19 — the cap for an endpoint seen thinking inside it (`endpoint-capabilities` § Room to think): its model's
 *  thinking and its answer together. deepseek-flash's morning call took up to 6,085 with its thinking. */
export const THINKING_OUTPUT_ALLOWANCE = 16_000;

/** The cap a call is sent with: `computeMaxTokens`, or room to think for an endpoint seen thinking, or seen stopped at
 *  the plain cap, and not refusing it, never above the slot's own ceiling. The input budget reserves the same
 *  (`chat-context-budget`); an endpoint sized by its window gets more on the call itself (`windowRoom`). */
export const outputAllowance = (hint: ModelHint, slot: LLMSlot): number => {
  const plain = computeMaxTokens(hint, slot);
  if (!roomFor(slot)) return plain;
  const roomy = Math.max(plain, THINKING_OUTPUT_ALLOWANCE);
  return slot.max_output_tokens == null ? roomy : Math.min(roomy, slot.max_output_tokens);
};

/** 2026-12-20 — the most a call is sent for an endpoint whose room was not enough either (`windowRoom`): twice room to
 *  think. A cap costs nothing unless it is used, but a provider that counts the cap a call asks for against a
 *  per-minute limit counts all of it, so the window's room is not the window's every token. */
export const WINDOW_ROOM_CEILING = 32_000;

/** 2026-12-20 — kept free in the window beyond the prompt's estimate: a JSON schema sent beside the messages, and the
 *  provider's own framing of them, which no estimate of the messages counts. */
export const WINDOW_ROOM_MARGIN = 2_000;

/** 2026-12-20 (D-344, the owner: "since there's a window now, we can give it its best or appropriate when known?") —
 *  what a prompt leaves for the reply in this endpoint's KNOWN window (`knownContextWindow`: typed, or stated by a
 *  refusal), up to {@link WINDOW_ROOM_CEILING} and never above the model's own maximum; none when the window is not
 *  known. `estimatedPromptTokens` is `estimateConservativeMessagesTokens` of the call's messages: taken into the
 *  provider's tokens by the endpoint's ratio once it is known, and before that left as it is, which counts more than the
 *  provider does and so leaves less room, never more. May be at or below the room the call has already; the caller
 *  sends it only when it is more. */
export const windowRoom = (slot: LLMSlot, estimatedPromptTokens: number): number | undefined => {
  const window = knownContextWindow(slot);
  if (window === undefined) return undefined;
  const ratio = estimateTokenRatio(slot);
  const prompt = ratio === undefined ? estimatedPromptTokens : Math.ceil(estimatedPromptTokens / ratio);
  const ceiling = slot.max_output_tokens == null ? WINDOW_ROOM_CEILING : Math.min(WINDOW_ROOM_CEILING, slot.max_output_tokens);
  return Math.min(ceiling, Math.floor(window - prompt - WINDOW_ROOM_MARGIN));
};

/** Whether extended reasoning should be enabled for this hint + slot combo. */
export const shouldEnableThinking = (hint: ModelHint, slot: LLMSlot): boolean =>
  hint === 'thinking' && slot.supports_thinking === true;

/** D-344 — the owner's thinking setting for a model, as a call's option: `true` on, `false` off,
 *  `undefined` when none is set (the provider's default). */
export const thinkingSettingOf = (slot: LLMSlot): boolean | undefined =>
  slot.thinking === 'on' ? true : slot.thinking === 'off' ? false : undefined;

/** D-344 — a call's thinking: the owner's setting for the model when there is one, else extended
 *  reasoning for the `thinking` tier on a slot that supports it, as before, else the provider's
 *  default (`undefined`: no switch is sent). */
export const resolveThinking = (hint: ModelHint, slot: LLMSlot): boolean | undefined =>
  thinkingSettingOf(slot) ?? (shouldEnableThinking(hint, slot) ? true : undefined);
