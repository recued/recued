/** D-428 §5.3 — an answer to a change is evidence of a problem, not that nothing changed.
 *  Keep the two audiences' words together through approval and restart. Only the call's detail
 *  goes to the model, through the same name-hiding pass as a failed read.
 *  ⚠ Model-facing (chat-prompt log). */
const CODE = 'app_error_in_doubt';

const noReason = 'The app answered with an error and gave no reason.';
const unsure = 'Recued cannot tell whether any of it was done';
const singleCallCaution = ` ${unsure}, so look there before you try again.`;

export const appChangeOutcome = (message: string, app_error: string) => ({
  kind: 'in_doubt' as const, code: CODE, message, app_error,
});

export class AppChangeError extends Error {
  readonly outcome;

  constructor(words: string) {
    const look = `${unsure}: look at the current state before you try again`;
    super(words
      ? `The app answered with an error: ${JSON.stringify(words)} ${look}, and correct what the app names. Do not send the same call again unless the app's answer says to.`
      : `${noReason} ${look}.`);
    const chars = Array.from(words);
    const short = chars.length > 200 ? `${chars.slice(0, 199).join('').trimEnd()}…` : words;
    const said = short ? `The app answered: “${short}”` : noReason;
    this.outcome = appChangeOutcome(this.message, said + singleCallCaution);
  }
}

/** Only the turn can see another successful call. Replace just the host's final caution on
 *  the saved receipt, leaving the app's words (even quotes and punctuation) intact. */
export const appChangeNotice = (receipt: string, title: string | undefined, ranToo: boolean): string => {
  if (!ranToo || !receipt.endsWith(singleCallCaution)) return title === undefined ? receipt : `“${title}” — ${receipt}`;
  const what = title === undefined ? 'an action' : `“${title}”`;
  const said = receipt.slice(0, -singleCallCaution.length);
  const reason = said === noReason ? ', and the app gave no reason.' : `. ${said}`;
  return `One try of ${what} ended with an error${reason} Another went through, so check that nothing is missing or there twice.`;
};

/** The host's settlement, or the same call's actionStatus result (status, no owner text). */
export const appChangeFailure = (result: unknown) => {
  if (result === null || typeof result !== 'object') return undefined;
  const { kind, status, code, message, app_error } = result as Record<string, unknown>;
  if ((kind !== 'in_doubt' && status !== 'in_doubt') || code !== CODE || typeof message !== 'string') return undefined;
  return {
    ok: false as const, reason: 'execution_error' as const, detail: message,
    ...(typeof app_error === 'string' ? { app_error } : {}),
  };
};
