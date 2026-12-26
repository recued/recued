/** D-201 Slice 10CC (the owner's ruling of 2026-12-24: a webhook may be public,
 *  and "internal should also work too") — the addresses a webhook's sender can
 *  post to, in the order and words its card lists them. Pure, so what is said
 *  is tested without a page; `webhooks-panel.ts` paints it. */

import type {
  WebhookIngressReadinessBlocker,
  WebhookIngressView,
  WebhookOwnNetworkAddress,
} from '@recued/contracts';

export interface WebhookAddressRow {
  /** Names its button, so focus comes back to it after a repaint. */
  key: string;
  label: string;
  /** Who can reach it. */
  hint: string;
  url: string;
  /** Its sender has this one, and the server still has it too. */
  in_use: boolean;
  /** False for an address the sender was given and the server no longer has. */
  offered: boolean;
}

/** What a side still needs before it takes messages. */
export interface WebhookSideMissing {
  side: 'own_network' | 'public';
  blockers: WebhookIngressReadinessBlocker[];
}

export interface WebhookAddressList {
  /** The one in use, then what works now. */
  rows: WebhookAddressRow[];
  /** The sides that take nothing yet, but for the one its sender is on: the
   *  card says that one's beside "Let messages in". */
  missing: WebhookSideMissing[];
  /** The server cannot see the address its computer has. */
  in_container: boolean;
}

const OWN_WORDS: Record<WebhookOwnNetworkAddress['kind'], { label: string; hint: string }> = {
  network: {
    label: 'In your own network',
    hint: 'For a sender in the same home or office network as your server.',
  },
  private_link: {
    label: 'Over a private link',
    hint: 'For a sender on the same private link as your server, such as Tailscale.',
  },
  computer: {
    label: 'On your server’s own computer',
    hint: 'For a program on the computer your server runs on.',
  },
  set_by_owner: {
    label: 'The address you gave your server',
    hint: 'From RECUED_PUBLIC_BASE_URL. For a sender that can reach it in your own network.',
  },
};

export const OWN_NETWORK_NOTE =
  'A message inside your own network is not encrypted on its way. Keep to a network you trust.';

export const OWN_NETWORK_CONTAINER_NOTE =
  'Your server runs in a container and cannot see its computer’s own address. For a sender on another device, '
  + 'put that computer’s address in place of 127.0.0.1, and press the button here all the same.';

/** Null for a webhook whose sender is always on the internet, and from a server
 *  older than this slice: its card shows the one public address, as before. */
export const webhookAddressList = (
  ingress: Pick<WebhookIngressView, 'endpoint_url' | 'own_network' | 'readiness'>,
): WebhookAddressList | null => {
  const own = ingress.own_network;
  if (own === undefined) return null;
  const { readiness } = ingress;
  const stands = readiness.registration_complete && readiness.registration_endpoint_matches;
  const publicBlockers = readiness.public_blockers ?? [];
  const publicReady = publicBlockers.length === 0;
  const publicRow: WebhookAddressRow[] = ingress.endpoint_url === null ? [] : [{
    key: 'public',
    label: 'From the internet',
    hint: 'For a sender anywhere, such as a service on the web.',
    url: ingress.endpoint_url,
    in_use: stands && own.confirmed_url === null,
    offered: true,
  }];
  const seen = new Map<WebhookOwnNetworkAddress['kind'], number>();
  const ownRows: WebhookAddressRow[] = own.addresses.map((address) => {
    const nth = seen.get(address.kind) ?? 0;
    seen.set(address.kind, nth + 1);
    return {
      key: nth === 0 ? address.kind : `${address.kind}-${String(nth + 1)}`,
      ...OWN_WORDS[address.kind],
      url: address.url,
      in_use: stands && own.confirmed_url === address.url,
      offered: true,
    };
  });
  // One the sender was given that is not on offer: the server may still have it
  // (a second address of the same computer), or have lost it.
  const given: WebhookAddressRow[] = own.confirmed_url === null
    || own.addresses.some((address) => address.url === own.confirmed_url)
    ? []
    : [{
        key: 'given',
        label: 'The address its sender has',
        hint: stands ? 'In your own network.' : 'Your server no longer has this address.',
        url: own.confirmed_url,
        in_use: stands,
        offered: false,
      }];
  const rows = publicReady
    ? [...given, ...publicRow, ...ownRows]
    : [...given, ...ownRows, ...publicRow];
  const side = own.confirmed_url !== null
    ? 'own_network'
    : readiness.registration_complete ? 'public' : null;
  const missing: WebhookSideMissing[] = [
    { side: 'own_network' as const, blockers: [...own.blockers] },
    {
      side: 'public' as const,
      // Without an address there is no certificate either: one thing to mend.
      blockers: publicBlockers.filter((blocker) => blocker !== 'tls_unavailable'
        || !publicBlockers.includes('public_url_unavailable')),
    },
  ].filter((one) => one.blockers.length > 0 && one.side !== side);
  return {
    rows: [...rows.filter((row) => row.in_use), ...rows.filter((row) => !row.in_use)],
    missing,
    in_container: own.in_container === true,
  };
};
