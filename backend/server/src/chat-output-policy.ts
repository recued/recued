/** ⛔⛔ `reasoning` COMES FIRST, AND THE ORDER IS THE WHOLE POINT — a field
 *  appended after `response` buys nothing, because the answer is already
 *  written by then.
 *
 *  🔑 WHY IT IS HERE AT ALL: this door calls with `output_format: 'json'`, which
 *  the OpenAI adapter turns into `response_format: {type:'json_object'}` —
 *  CONSTRAINED DECODING, not a prompt instruction. Under that constraint the
 *  model answers straight into the first key it is given, and with `response`
 *  first that key IS the final answer, so a derivation has nowhere to happen.
 *  Measured on the bench-276 packet, one captured turn replayed with only the
 *  SHAPE varying: 11/16 correct with `response` first, 16/16 with `reasoning`
 *  first (Fisher two-tailed p = 0.043). The same packet sent WITHOUT json mode
 *  is 31/31 — so the constraint was costing ~26 points and this recovers them.
 *
 *  ⛔ NOT THE SAME AS A PROMPT INSTRUCTION TO EMIT JSON, and that distinction is
 *  why this was missed for so long. Shipping this very text as a system message
 *  WITHOUT `response_format` measured 11/11 — the envelope reads as innocent
 *  every way except the one the door actually uses.
 *
 *  🔑 THE SYMPTOM, IN HINDSIGHT: answers that STATED a figure and then computed a
 *  different one. Two baseline runs headlined $12,337.50 and $12,600, worked
 *  through the arithmetic inside the reply, and landed on $11,397.50 — the model
 *  was reasoning in the `response` string after committing to a number.
 *
 *  ⚠ THE "never shown to the user" CLAUSE IS A PROMISE THE SUBSTRATE KEEPS, not
 *  a hope. The user-visible reply is `currentAiOutput.response` (this file) and
 *  the streamed `final_text` is that same text (`middleware/pipeline.ts`); no
 *  surface renders the envelope. Break that and this line becomes a lie told to
 *  the model about its own privacy.
 *
 *  ⚠ COSTS OUTPUT TOKENS ON EVERY TURN, including the trivial ones that need no
 *  derivation. That is the open trade — see the optimization log entry. */
import { BROWSER_TOOLKIT_RECIPE_SLUGS } from '@recued/contracts';
import { MAIL_WORK_OUTPUT_SHAPE } from './mail-work-investigation-guidance.js';

/** The baseline remains unchanged for on/default. Off is selected after routing. */
export const CHAT_OUTPUT_SHAPE = `AIOutput shape:
{
  "reasoning": "<work the answer out here FIRST, in full, before writing \"response\". Show any arithmetic step by step. This field is internal and is never shown to the user.>",
  "response": "<short, calm reply>",
  "events": [ {"kind": "extraction.<class>", "payload": {...}}, ... ],
  "tool_calls": [{ "tool": "<recipe_slug>", "args": {...} }],
  "nothing_outstanding": <true only when you plan no further action — the ask is answered, or you have concluded it cannot be answered. Omit it otherwise.>
}`;

/** D-433 §4, §6 — the envelope of a reply whose changes go on one card: a change may carry a short name, and one that must wait
 *  for another names it. ⚠ Model-facing, as measured: see `chat-prompt-optimization-log.md`. */
export const CHAT_CARD_OUTPUT_SHAPE = CHAT_OUTPUT_SHAPE.replace(/^  "tool_calls":[^\n]*/m,
  () => '  "tool_calls": [{ "tool": "<recipe_slug>", "args": {...}, "name": "<a change only: two to five words for it>", '
    + '"after": <only for a change that must wait for another change of this list: that change\'s "name", word for word> }],');
const CHANGES_TOGETHER = 'Put every change the message calls for in the same "tool_calls", so the owner sees them together and '
  + 'answers each. Where one of them should happen only once another has gone through (they said "once", "after", "if" or "then", or '
  + 'it takes the place of what the other one cancels, moves or removes, like a new event at the hour of the one taken out), give it '
  + '"after", the other\'s name: it is put to them only once that one has gone through, and falls away if they decline that one. '
  + 'Leave "after" out of a change that is good on its own.';
/** The prompt with both, the words right behind its sentence on what acts. `undefined`: it has no place for them. */
export const withChangeMarks = (prompt: string): string | undefined => {
  const told = prompt.replace(CHAT_OUTPUT_SHAPE, () => CHAT_CARD_OUTPUT_SHAPE);
  const both = told.replace(/only (?:"tool_calls" requests an action|a "tool_calls" entry does anything at all)\./u, (said) => `${said} ${CHANGES_TOGETHER}`);
  return told === prompt || both === told ? undefined : both;
};

// Use a separate envelope only when no tool is available. A lookup
// must never inherit the reply field from a tool-call example.
export const AUTOMATION_REPLY_OUTPUT_SHAPE = CHAT_OUTPUT_SHAPE
  .replace(/^  "reasoning":.*$/m,
    '  "automation_reply": "<required: hold, control, decline, explain, draft, reminder or clarify>",\n  "reasoning": "<internal, never shown>",')
  .replace(/^  "events":[^\n]*/m,'  "events": [],')
  .replace(/^  "tool_calls":[^\n]*/m,'  "tool_calls": [],');

export const CHAT_THINKING_OFF_GUIDANCE =
  'Internal reasoning output is disabled for this call. Omit the "reasoning" field and return only the declared result fields.';

/** For a thinking-off model once the turn acts on a page ({@link browserActionContext}): it ends the instructions,
 *  from the round after the turn's first browser call, which costs that round's cache once.
 *  ⛔ Not the end of the request. There (736460d789, D-164 amendment 7) it was the last thing the model read, and the
 *  model opened a long list with `table`, which truncates it: on the 2,000-box AR64 deepseek-flash did so 9 of 10
 *  times against 1 of 10 with it here, and qwen3.7-plus answered 0 of 8 (bench `0500f931`, 2026-12-19). */
export const BROWSER_NEXT_ACTION_GUIDANCE =
  'Browser control: emit one next action batch using only controls grounded in the current read. '
  + 'Use table for existing tables/grids, read.data_format:"entries" for list records and form:"text" for prose. Batch table/click/wait/table on '
  + 'an observed repeated layout; verify changed rows even when the URL stays the same. End the batch with a read, table '
  + 'or then_read after navigation or form submission. Return that observation before planning '
  + 'actions that depend on an unknown page. Correct reported argument errors; use data.describe for unfamiliar transforms '
  + 'and do not repeat an unchanged rejected call. Keep response empty while requesting tools; do not narrate a future plan, '
  + 'copy page contents or repeat tool definitions in the output.';

const REASONING_LINE = /^  "reasoning":[^\n]*\n/m;

/** 2026-12-25 — the system prompt a chat call is sent with when a Claude answers (`llm.system_prompt_for_claude`, chosen in
 *  `@recued/llm` once the source is resolved): the same without the one line that asks for the whole working first.
 *
 *  ⛔ A CLAUDE DECLINES A PROMPT THAT ASKS FOR ITS REASONING, by design, and the owner reads that the AI declined. Asked with
 *  the line, Sonnet 5.6, Opus 5.6 and Haiku 5.5 declined 10 of 10; without it they answered 31 of 31 and gave a sum right at
 *  once 40 of 41 times. A Claude thinks before it answers, as a rule, so it needs no room for it in the answer.
 *  ⛔ Every other model keeps the line: under JSON mode it is worth 11 of 16 → 16 of 16 (the head of this file).
 *  The envelope of an automation's reply says only "<internal, never shown>" and was answered 6 of 6: it stays. */
export const chatClaudeSystemPrompt = (prompt: string): string => [CHAT_OUTPUT_SHAPE, CHAT_CARD_OUTPUT_SHAPE].reduce(
  (sent, shape) => sent.replace(shape, () => shape.replace(REASONING_LINE, '')), prompt);

/** A model call with that prompt beside its own. Every door that sends the envelope above goes through here: Chat, and the
 *  gateway other apps reach the owner's AI by. */
export const withClaudePrompt = (input: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const prompt = input['llm.system_prompt'];
  const forClaude = typeof prompt === 'string' ? chatClaudeSystemPrompt(prompt) : prompt;
  return forClaude === prompt ? { ...input } : { ...input, 'llm.system_prompt_for_claude': forClaude };
};

/** Replaces only host-owned envelopes; evidence and owner text stay untouched. */
export const chatThinkingOffPrompt = (prompt: string, additionalShape: string, browserAction = false): string => {
  let changed = false;
  for (const shape of [CHAT_OUTPUT_SHAPE, CHAT_CARD_OUTPUT_SHAPE, AUTOMATION_REPLY_OUTPUT_SHAPE, additionalShape]) {
    if (!shape || !prompt.includes(shape)) continue;
    const compact = shape.replace(REASONING_LINE, '');
    prompt = prompt.replace(shape, () => `${compact}\n${CHAT_THINKING_OFF_GUIDANCE}`);
    changed = true;
  }
  return changed && browserAction ? `${prompt}\n\n${BROWSER_NEXT_ACTION_GUIDANCE}` : prompt;
};

/** 2026-12-21 — the system prompt a chat call is sent with when its source thinks off
 *  (`llm.system_prompt_when_thinking_off`, chosen in `@recued/llm` once the source is resolved). The orchestrator
 *  sends it and the turn measures it, so the two cannot drift apart. */
export const chatOffSystemPrompt = (prompt: string, browserAction: boolean): string =>
  chatThinkingOffPrompt(prompt, MAIL_WORK_OUTPUT_SHAPE, browserAction);

/** 2026-12-21 (the owner: "do step 1") — the longer of the two system prompts a chat call may be sent with: the one
 *  every trim and fold measures.
 *
 *  ⛔ THE SOURCE IS NOT KNOWN WHEN THE PACKET IS MEASURED. The off variant is swapped in after the trim, by the source
 *  the call resolves to, and in browser work it is the longer one: 343 estimated tokens more for a prompt carrying the
 *  chat output shape, the next-action guidance it adds. Measured on the base, every browser packet went out that much
 *  past the budget it was fitted to, and each one the provider took raised the floor the next budget stood on (157 of
 *  411 packets on the bench's 64,000 window, median 512 over). */
export const longestChatSystemPrompt = (prompt: string, browserAction: boolean): string => {
  const off = chatOffSystemPrompt(prompt, browserAction);
  // Compared as the estimate counts them, in UTF-8 bytes: both carry characters wider than one.
  return Buffer.byteLength(off, 'utf8') > Buffer.byteLength(prompt, 'utf8') ? off : prompt;
};

export const browserActionContext = (namedPages: readonly unknown[] | undefined,
  calls: readonly { readonly tool_name: string }[] | undefined): boolean => Boolean(namedPages?.length)
  || Boolean(calls?.some(call => BROWSER_TOOLKIT_RECIPE_SLUGS.has(call.tool_name.slice(call.tool_name.lastIndexOf('/') + 1))));
