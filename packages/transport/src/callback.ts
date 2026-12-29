/** D-158 P2 — the interactive-prompt callback codec.
 *
 *  An `OutboundPrompt` option's vendor callback payload — a Slack button
 *  `value`, a Telegram inline-keyboard `callback_data` — carries the
 *  prompt's `correlation_id` and the chosen option id, joined by a `|`.
 *  The inbound button press round-trips that string back verbatim;
 *  `decodeChoice` recovers the pair.
 *
 *  Split on the FIRST `|`: `correlation_id` is `|`-free by the
 *  `OutboundPrompt` contract, so everything after the first separator is
 *  the option id (which therefore MAY itself contain a `|`).
 *
 *  2026-12-26 — two more buttons belong to a question whether an answer is
 *  meant: the one that says yes, and the one back to the answers. Both begin
 *  with the separator, which no option's payload does, since a
 *  `correlation_id` is never empty. So neither can be taken for an option,
 *  whatever its id, and it costs one of Telegram's 64 bytes.
 *
 *  Spec: D-158 § P2 / A.4.
 */

import type { PromptPress } from './types.js';

/** The callback-payload field separator. */
const SEPARATOR = '|';

/** Encode `(correlation_id, option_id)` into one vendor callback
 *  string. The caller guarantees `correlation_id` is `|`-free
 *  (`OutboundPrompt` contract). `press`: a button of the question whether
 *  the option is meant; "Back" names no option. */
export const encodeChoice = (
  correlation_id: string,
  option_id: string,
  press?: PromptPress,
): string =>
  `${press === undefined ? '' : SEPARATOR}${correlation_id}${SEPARATOR}${press === 'back' ? '' : option_id}`;

/** Decode a vendor callback string back into its pair, or `null` when
 *  the string is not a well-formed encoding — no separator, an empty
 *  `correlation_id`, or an empty option id. ⛔ "Back" comes out with an
 *  empty option id: a reader that does not know it chooses nothing. */
export const decodeChoice = (
  data: string,
): { correlation_id: string; option_id: string; press?: PromptPress } | null => {
  const asked = data.startsWith(SEPARATOR);
  const pair = asked ? data.slice(SEPARATOR.length) : data;
  const at = pair.indexOf(SEPARATOR);
  // No separator (-1), or it is the first byte (empty correlation_id):
  // neither is a valid encoding.
  if (at <= 0) return null;
  const choice = { correlation_id: pair.slice(0, at), option_id: pair.slice(at + 1) };
  if (choice.option_id === '') return asked ? { ...choice, press: 'back' } : null;
  return asked ? { ...choice, press: 'confirmed' } : choice;
};
