/** What an AI reads after the owner's no, or after an approval nobody answered, beside the words that say what did not run:
 *  how far that goes.
 *
 *  ⛔ A SENTENCE ABOUT ONE CALL LEAVES THE OTHER WAYS OPEN. Told only "The owner said no to it, so it did not run", an AI
 *  took the next way to the same end: refused a bank transfer, DeepSeek V4 Pro paid the same bill by card in 15 of 15
 *  tries (2026-12-23), and in 9 of 9 when the approval had only expired. With the words below, none of the eight models
 *  we tried did, and each still did it once the owner asked for it after all. Counts, and the wordings that failed:
 *  `chat-prompt-optimization-log.md`.
 *
 *  - "Until the owner says otherwise" is what lets the owner change their mind. A wording without it ("don't do it another
 *    way") was held against the owner's own later yes.
 *  - The second sentence keeps a no to one thing from ending the work, and gets it told: without it, most reports said
 *    nothing of the refusal.
 *  - "say", not "tell the owner": the LLM gateway's AI talks to the owner's customer.
 *
 *  ⚠ Model-facing strings — see `chat-prompt-optimization-log.md`. */
export const OWNER_SAID_NO = 'The owner said no to it, so it did not run.';
export const OWNER_NO_ANOTHER_WAY = 'Until the owner says otherwise, don\'t do the same thing another way.';
/** No one said no, and no one said yes either. */
export const NO_ANSWER_ANOTHER_WAY = 'Until the owner says yes, don\'t do the same thing another way.';
const CARRY_ON = 'Go on with the rest, and say what is not done.';
/** Each with the rest, for an AI whose work goes on. */
export const AFTER_OWNER_NO = `${OWNER_NO_ANOTHER_WAY} ${CARRY_ON}`;
export const AFTER_NO_ANSWER = `${NO_ANSWER_ANOTHER_WAY} ${CARRY_ON}`;
