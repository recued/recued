/** D-437 §4.7 — whether an answer refuses the sign-in it was sent, for the checks an owner makes in Settings.
 *
 *  A 401 does. A 403 does too, unless it reports a reached limit: that says nothing about the key, and an anonymous call
 *  that meets one does not prove that the address asks for a sign-in. It reads the body of a 403, so ask before it is
 *  thrown away. */
import { readBoundedResponseText, vendorLimit } from '@recued/ingredients';

const BODY_MAX_BYTES = 64 * 1024;

export const refusesSignIn = async (
  response: { readonly status: number; readonly headers?: Pick<Headers, 'get'> },
  now: number,
): Promise<boolean> => {
  if (response.status !== 403) return response.status === 401;
  const body = await readBoundedResponseText(response as Response, BODY_MAX_BYTES).then(({ text }) => text, () => undefined);
  return vendorLimit(403, response.headers ?? new Headers(), body, now) === undefined;
};
