import { IngredientError } from './types.js';

/** A failed send as a step reports it, for everything that sends through a mail account: the kernel's operations, and an email that
 *  goes out over a notification connection (`mail-post`).
 *
 *  2026-12-25 — the second passed the provider's error on as it was. An email whose line broke half way was booked as failed,
 *  so an automation tried it again and the customer could have it twice. */
export const mailSendFailure = (err: unknown, slug: string, sender_mail_instance: string): unknown => {
  // Translate the rpc-layer "slug not registered" error
  // (`RpcError('not_found')` from `requireMailCollection`) into
  // a recipe-friendly typed code so the surface is consistent
  // with the other MAIL_SEND_* codes from P1.2.
  if (isCollectionNotFoundError(err)) {
    return new IngredientError(
      'MAIL_INSTANCE_NOT_FOUND',
      `${slug}: '${sender_mail_instance}' is not a registered mail account`,
      { slug, sender_mail_instance },
    );
  }
  // D-145 engine-wiring slice 3b.3 — a send that fails in
  // flight (provider 5xx, malformed ack, SMTP socket drop /
  // timeout) is genuine uncertain delivery: the message may
  // already be queued or sent. The gmail / graph / imap
  // providers surface every such failure as the single
  // `MAIL_SEND_NETWORK_FAILED` bucket — normalise it to the
  // `ACTION_DELIVERY_UNCERTAIN` code the commit Gateway keys on
  // (`isInDoubtError`) so the commit records `in_doubt`, not a
  // wrong `failed` that would invite a blind double-send retry.
  // Confirmed pre-send failures (`MAIL_SEND_AUTH_FAILED` /
  // `MAIL_SEND_RECIPIENT_INVALID` / capability + self-loop
  // guards) keep their codes — those genuinely never sent. The
  // original code is preserved in `details.mail_send_code`.
  // (Honours the slice-3b.2 cross-slice obligation: every
  // executor capable of uncertain delivery surfaces
  // `ACTION_DELIVERY_UNCERTAIN`.) Other errors — confirmed-
  // failure `IngredientError`s, rpc transport errors —
  // propagate unchanged.
  // 2026-12-25 — and so does one whose mail account PROVED that nothing left (`not_sent`: its server could not be reached, or
  // refused it). Called uncertain, it asked the owner "Did it go through?" beside the notice of the error, and turned an
  // automation off that only had to run again.
  if (err instanceof IngredientError && err.code === 'MAIL_SEND_NETWORK_FAILED' && err.details?.not_sent !== true) {
    return new IngredientError('ACTION_DELIVERY_UNCERTAIN', err.message, {
      ...(err.details ?? {}),
      slug,
      mail_send_code: 'MAIL_SEND_NETWORK_FAILED',
    });
  }
  return err;
};

/** D-127 P2.1 — duck-type the rpc-layer "slug not registered" error.
 *  `RpcError` lives in `@recued/contracts` but importing it here would
 *  pull every recipe surface against the rpc namespace. Instead we
 *  recognize the shape: `{ code: 'not_found', message: string }`.
 *  Translating to `MAIL_INSTANCE_NOT_FOUND` is purely a recipe-
 *  surface ergonomic — the rpc reason is preserved in the inner
 *  message via the dispatcher chain. */
const isCollectionNotFoundError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  if (e.code !== 'not_found') return false;
  if (typeof e.message !== 'string') return false;
  return e.message.includes('COLLECTION_NOT_FOUND')
    || e.message.includes('not found');
};
