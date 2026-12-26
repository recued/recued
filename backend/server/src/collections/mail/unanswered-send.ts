/** 2026-12-25 — a send that failed: whether that proves nothing left (`details.not_sent`), for a request Gmail or Outlook never
 *  answered.
 *
 *  Such a request threw as it was. With the line broken half way it was booked as a network error, "check your connection and try
 *  again", though the email may have been out; with the internet down it was booked as an email nobody could be sure of, though
 *  nothing had left. A mail server spoken to directly has the same rule (`smtpProvablyNotAccepted`).
 *
 *  ⛔ Only a connection that was never made is proof (D-207). A reset, a closed socket and a timeout prove nothing. */
import { IngredientError } from '@recued/ingredients';
import { requestNeverLeft } from '@recued/transport';

/** What a send's request ends as when no answer came. An error that says more already (a stopped run) stays as it is. */
export const unansweredSend = (error: unknown, at: { readonly kind: 'gmail' | 'graph'; readonly slug: string }): unknown => {
  if (error instanceof IngredientError) return error;
  const name = at.kind === 'gmail' ? 'Gmail' : 'Outlook';
  return requestNeverLeft(error)
    ? new IngredientError('MAIL_SEND_NETWORK_FAILED', `${name} could not be reached, so this email was not sent.`, { ...at, not_sent: true })
    : new IngredientError('MAIL_SEND_NETWORK_FAILED', `The connection to ${name} broke before it said whether this email went out.`, { ...at });
};

/** The same error, with its proof: it came before the email was handed over (the account's sign-in). It keeps its class and its code,
 *  which say what the owner has to do. */
export const beforeTheSend = (error: unknown): unknown => (error instanceof Error
  ? Object.assign(error, { details: { ...(error as { details?: Record<string, unknown> }).details, not_sent: true } })
  : error);

/** Whether a failed send proves that nothing left, whatever kind of error it is. */
export const provedNotSent = (error: unknown): boolean =>
  (error as { readonly details?: { readonly not_sent?: unknown } } | null | undefined)?.details?.not_sent === true;
