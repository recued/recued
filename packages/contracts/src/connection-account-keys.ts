/** D-443 — services whose accounts hand out their own short-lived keys.
 *
 *  The owner makes a client ID and a secret once. Recued exchanges them for a key at the ACCOUNT's
 *  address and again before it ends, so the token address follows from the connection's own address:
 *  nobody types it, and nobody can name another one (D-218 § 7.5b does the same for Bluesky).
 *  ⛔ The address has to be the service's. The secret is sent there, and a mistyped `acme.zendesk.co`
 *  would hand it to whoever owns that name. */

interface AccountKeys {
  /** What the owner's address looks like. Everything after its first dot is the service's own domain. */
  readonly like: string;
  readonly whose: string;
  readonly path: string;
  /** The header the service reads the key from, where that is not `Authorization: Bearer`. */
  readonly header?: string;
  /** What the request says besides the client ID, secret and scope. */
  readonly ask?: Readonly<Record<string, string>>;
}

const ACCOUNT_KEYS: Readonly<Record<string, AccountKeys>> = {
  shopify: {
    like: 'https://your-store.myshopify.com', whose: 'your store’s own Shopify address',
    path: '/admin/oauth/access_token', header: 'X-Shopify-Access-Token',
  },
  zendesk: {
    like: 'https://your-company.zendesk.com', whose: 'your company’s Zendesk address',
    path: '/oauth/tokens',
    // ⛔ Half an hour, as Zendesk gives newer clients anyway. One made before 30 April 2026 gets a key
    // that never ends unless the request says so, and Recued would then fetch another for every call.
    ask: { expires_in: '1800' },
  },
};

export const accountHandsOutKeys = (vendor: unknown): vendor is string =>
  typeof vendor === 'string' && Object.hasOwn(ACCOUNT_KEYS, vendor);

/** Where this account's keys come from and how they are sent, or `undefined` for any other service.
 *  Throws, in words for the owner, when the address is not an account of the service. */
export const accountKeySource = (vendor: unknown, baseUrl: unknown): {
  readonly token_endpoint: string;
  readonly token_header?: string;
  readonly ask?: Readonly<Record<string, string>>;
} | undefined => {
  if (!accountHandsOutKeys(vendor)) return undefined;
  const { like, whose, path, header, ask } = ACCOUNT_KEYS[vendor]!;
  let url: URL | undefined;
  try { url = new URL(String(baseUrl)); } catch { /* Said below. */ }
  if (url?.protocol !== 'https:' || url.port || url.username || url.password
    || !url.hostname.endsWith(like.slice(like.indexOf('.')))) {
    throw new Error(`Use ${whose}, such as ${like}.`);
  }
  return { token_endpoint: url.origin + path,
    ...(header === undefined ? {} : { token_header: header }), ...(ask === undefined ? {} : { ask }) };
};
