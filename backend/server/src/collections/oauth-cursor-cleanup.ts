import type { CollectionInstanceRecord } from './instance-store.js';
import type { OAuthAccountStore } from './mail/oauth.js';

/** A borrowed source owns its grant; removal only reclaims this lane's cursors. */
export const purgeBorrowedOAuthCursors = async (row: CollectionInstanceRecord, store: OAuthAccountStore): Promise<void> => {
  const slug = typeof row.config.account_slug === 'string' ? row.config.account_slug : row.slug;
  const prefix = row.adapter_type + '.' + slug + '.';
  const ownNamespace = slug.startsWith(row.platform === 'mail' ? 'managed-mail:' : 'managed-calendar:');
  const isCursor = (key: string): boolean => key.startsWith(prefix) && (ownNamespace || (row.platform === 'mail'
    ? row.adapter_type === 'gmail' ? key === prefix + 'history_id' : key.startsWith(prefix + 'delta_link.')
    : key.startsWith(prefix + (row.adapter_type === 'gcal' ? 'sync_token.' : 'cal_delta_link.'))));
  if (store.getAll) {
    for (const key of Object.keys(await store.getAll())) if (isCursor(key)) await store.delete(key);
  } else if (row.platform === 'mail' && row.adapter_type === 'gmail') await store.delete(prefix + 'history_id');
};

/** What an account's own sign-in is kept as, under `<provider>.<slug>.`. */
export const OAUTH_SIGN_IN_KEYS = ['access_token', 'refresh_token', 'expires_at', 'granted_scopes', 'grant_generation'] as const;
const CALENDAR_SIGN_IN = new RegExp(`^((?:gcal|graph)\\.[^.]+)\\.(?:${OAUTH_SIGN_IN_KEYS.join('|')})$`, 'u');

/** Forgets the Google Calendar and Microsoft sign-ins that no account uses: until 2027-01-01 removing a calendar left its own
 *  behind, and an account that could not be added still does. `rows`: every account there is, mailboxes too.
 *  ⛔ Only before the server answers: a sign-in is written before its account's row, so later one without a row can be somebody's
 *  who is signing in right now. */
export const forgetUnusedSignIns = async (rows: readonly CollectionInstanceRecord[], store: Pick<OAuthAccountStore, 'getAll' | 'delete'>): Promise<void> => {
  const used = new Set(rows.flatMap((row) => [row.slug, row.config.account_slug].map((slug) => `${row.adapter_type}.${String(slug)}`)));
  for (const key of Object.keys(await store.getAll?.() ?? {})) {
    const account = CALENDAR_SIGN_IN.exec(key)?.[1];
    if (account !== undefined && !used.has(account)) await store.delete(key);
  }
};
