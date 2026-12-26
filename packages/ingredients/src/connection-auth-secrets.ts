import { requestSignatureSecrets } from '@recued/contracts';
import type { ConnectionAuth } from '@recued/contracts';

/** Every credential a connection sends or signs with, to take out of a text Recued did not write (`hideValues`): the
 *  error of a failed health check, or the reason an app gives for refusing a call. Not the addresses, permission names
 *  and field names kept beside them: an error needs those words. */
export const connectionAuthSecrets = (auth: ConnectionAuth): readonly string[] => {
  const authRecord = auth as unknown as Record<string, unknown>;
  const secrets: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value.length > 0) secrets.push(value);
  };
  switch (auth.type) {
    case 'managed_oauth':
      add(auth.authorization_receipt);
      break;
    case 'bearer':
      add(authRecord.token);
      break;
    case 'basic': {
      add(authRecord.username);
      add(authRecord.password);
      if (typeof authRecord.username === 'string' && typeof authRecord.password === 'string') {
        add(btoa(`${authRecord.username}:${authRecord.password}`));
      }
      break;
    }
    case 'header':
      if (Array.isArray(authRecord.headers)) {
        for (const entry of authRecord.headers) {
          if (entry && typeof entry === 'object') {
            const { value } = entry as Record<string, unknown>;
            add(value);
            // `Bearer <key>`: an error can quote the key without the word before it.
            if (typeof value === 'string') add(/^\S+ +(\S{8,})$/.exec(value)?.[1]);
          }
        }
      }
      break;
    case 'query':
      add(authRecord.value);
      break;
    case 'oauth2_refresh':
    case 'oauth2_client_credentials':
      add(authRecord.current_access_token);
      break;
    // D-218 — the APP PASSWORD is a reusable account credential, not a short-lived
    // token. ⚠ All three are added, not just the access token: the refresh JWT is
    // a live credential in its own right, and the app password is the one
    // that survives revoking everything else.
    case 'atproto_session':
      add(authRecord.app_password);
      add(authRecord.current_access_token);
      add(authRecord.refresh_token);
      break;
    // ⛔ The signing secret, and the api key beside it. The secret NEVER goes
    // on the wire in any scheme — it only keys a MAC — so it cannot leak by
    // being sent. It leaks by being ECHOED, which is what this function
    // exists to stop. Delegated to `requestSignatureSecrets` so the list
    // lives next to the shape it describes rather than here.
    case 'request_signature':
      for (const secret of requestSignatureSecrets(auth)) add(secret);
      break;
    // ⚠ EVERY entry's value, and only the values. A `body_field` record's
    // field NAMES are vendor vocabulary (`access_token`), not secrets —
    // redacting them would blank ordinary words out of an error message and
    // make it unreadable, while the values are durable vendor credentials
    // (Plaid's per-Item access token is the motivating one) that a failing
    // target may echo straight back in its own error body.
    case 'body_field':
      if (Array.isArray(authRecord.fields)) {
        for (const entry of authRecord.fields) {
          if (entry && typeof entry === 'object') {
            add((entry as Record<string, unknown>).value);
          }
        }
      }
      break;
    case 'env':
      for (const { value } of auth.variables) add(value);
      break;
    case 'none':
      break;
    // ⛔⛔ D-218 recorded this switch as "the one that would have leaked": with no
    // `default` and no exhaustiveness check, a widened `ConnectionAuth` fell
    // through collecting NOTHING, and the compiler said nothing. `never` makes
    // the next member a compile error here instead of a silent leak.
    default: {
      const unreachable: never = auth;
      void unreachable;
      break;
    }
  }
  return secrets;
};
