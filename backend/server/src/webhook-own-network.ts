/** D-201 Slice 10CC — webhooks from the owner's own network.
 *
 *  Until 2026-12-24 a webhook needed a public https address (D-096), so a Home
 *  Assistant, a NAS or a phone on the home Wi-Fi could send to a Recued in the
 *  same house only by way of the internet. The owner ruled that a webhook may
 *  be public "and internal should also work too".
 *
 *  The owner gives the sender one of the addresses this server has. A public
 *  one is https and follows the rules it always had. One in the owner's own
 *  network is plain http on the LAN listener, and follows these:
 *
 *   - It needs no public address, no certificate, no `webhooks_enabled` and no
 *     `collection.webhook.public_reachable`: only LAN on for `/webhooks` on
 *     the Exposure grid.
 *   - ⛔ It takes nothing from the internet, whatever stands in front of the
 *     server: the request must come in on the LAN listener, from an address
 *     inside the owner's own network, and so must every hop a proxy names. A
 *     proxy or tunnel on the same computer reaches the LAN listener from
 *     127.0.0.1, so the socket's address alone says nothing about where a
 *     message started.
 *   - The webhook's own secret, size, rate and pause rules hold as on the
 *     public side.
 *
 *  Everything here is a pure function of what the caller hands in; the
 *  composition root (`serve/compose-listeners.ts`) supplies the live facts. */

import type { WebhookOwnNetworkAddress } from '@recued/contracts';
import { isCgnatIpv4, isOwnNetworkAddress } from './network/resolve-lan-address.js';

/** The LAN listener as it is bound right now. */
export interface OwnNetworkListener {
  readonly port: number;
  readonly bind_address: string;
}

export interface OwnNetworkWebhookFacts {
  /** Null while it is not bound. */
  readonly listener: OwnNetworkListener | null;
  /** This computer's address in the owner's network now, as pairing publishes
   *  it (`resolveLanAddress().address`); a loopback one when it knows none. */
  readonly lan_address: string;
  /** Every IPv4 address this computer has now, loopback left out. */
  readonly interface_addresses: readonly string[];
  /** Whether this server runs in a container. */
  readonly in_container: boolean;
  /** Plain http addresses the owner gave this server themselves. */
  readonly set_by_owner: readonly string[];
}

const WEBHOOK_PATH = '/v1/webhooks/';

const isLoopback = (address: string): boolean => /^127\./u.test(address);

/** Docker's and Podman's own networks: what a container sees as "its" address,
 *  and what no device in the owner's network can reach. */
const isContainerNetworkIpv4 = (address: string): boolean =>
  /^172\.(1[6-9]|2[0-9]|3[01])\./u.test(address) || /^10\.88\./u.test(address);

/** The listener answers on an address when it is bound to it, or to every one. */
const listenerServes = (listener: OwnNetworkListener, address: string): boolean =>
  listener.bind_address === '0.0.0.0'
  || listener.bind_address === '::'
  || listener.bind_address === address;

/** A plain http base the owner gave the server: no credentials, no query, no
 *  fragment. The path a proxy of theirs may add stays. */
const ownerHttpBase = (raw: string): string | null => {
  if (raw.includes('?') || raw.includes('#')) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:'
      || parsed.username.length > 0
      || parsed.password.length > 0) return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/u, '')}`;
  } catch {
    return null;
  }
};

/** The addresses to offer for one webhook, best first. An address set by the
 *  owner comes first: they know their network, and in a container it is the
 *  only one that can name it. */
export const ownNetworkWebhookAddresses = (
  facts: OwnNetworkWebhookFacts,
  publicId: string,
): WebhookOwnNetworkAddress[] => {
  const offered: WebhookOwnNetworkAddress[] = [];
  const add = (base: string, kind: WebhookOwnNetworkAddress['kind']): void => {
    const url = `${base}${WEBHOOK_PATH}${publicId}`;
    if (!offered.some((one) => one.url === url)) offered.push({ url, kind });
  };
  for (const raw of facts.set_by_owner) {
    const base = ownerHttpBase(raw);
    if (base !== null) add(base, 'set_by_owner');
  }
  const { listener } = facts;
  if (listener === null) return offered;
  const reachable = (address: string): boolean => listenerServes(listener, address)
    && !(facts.in_container && isContainerNetworkIpv4(address));
  if (!isLoopback(facts.lan_address)
    && isOwnNetworkAddress(facts.lan_address)
    && reachable(facts.lan_address)) {
    add(`http://${facts.lan_address}:${String(listener.port)}`, 'network');
  }
  for (const address of facts.interface_addresses) {
    if (isCgnatIpv4(address) && reachable(address)) {
      add(`http://${address}:${String(listener.port)}`, 'private_link');
    }
  }
  // `127.0.0.1`, never `localhost`: the listener is IPv4, and `localhost` is
  // `::1` first on many systems.
  if (listenerServes(listener, '127.0.0.1')) {
    add(`http://127.0.0.1:${String(listener.port)}`, 'computer');
  }
  return offered;
};

/** Does this server still have the address the sender was given? Any address
 *  this computer has counts, not only those offered first: on a computer with
 *  a cable and Wi-Fi the first choice changes and both still answer. */
export const ownNetworkWebhookAddressStands = (
  facts: OwnNetworkWebhookFacts,
  publicId: string,
  confirmedUrl: string,
): boolean => {
  if (ownNetworkWebhookAddresses(facts, publicId).some((one) => one.url === confirmedUrl)) {
    return true;
  }
  const { listener } = facts;
  return listener !== null && facts.interface_addresses.some((address) =>
    listenerServes(listener, address)
    && confirmedUrl === `http://${address}:${String(listener.port)}${WEBHOOK_PATH}${publicId}`);
};
