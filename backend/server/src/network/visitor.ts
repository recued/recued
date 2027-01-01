/** Whom a visit is counted for.
 *
 *  Behind a proxy every connection comes from the proxy. Counted by that, all customers of a shop were one visitor: of 20 who
 *  approved an offer within an hour, 2 got through (measured 2026-12-31, behind Caddy, nginx and HAProxy alike). So a proxy
 *  Recued knows is believed about who visits: one on this computer or in the owner's own network, or whatever
 *  `network.trusted_proxies` says instead.
 *
 *  ⛔ For counting, and to tell a program who visits (`visitorForPrograms`), never for a right. What lets a request do more asks
 *  `request-origin.ts`, which wants EVERY hop near. Here one is enough, and behind Docker Desktop and some routers a stranger has
 *  an address of the own network, so they can write there whom they like. All it gets them is a count of their own. */

import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { createRuntimeConfigStore, type RuntimeConfigStore } from '@recued/config';
import { isThisComputer } from '@recued/server-tls';
import { isPublicAddress } from '../http-toolkit/public-fetch.js';
import { headerText, hopAddress } from './request-origin.js';
import { isOwnNetworkAddress } from './resolve-lan-address.js';

export interface Visitor {
  readonly address: string;
  /** Everybody who comes through here looks alike: a proxy that named nobody (an nginx that was not told to, a container's door,
   *  a router's), or Cloudflare while nobody said to believe it. A tablet at the counter has it too, and stands for many as well. */
  readonly many: boolean;
}
/** How many times as much as one visitor such an address may do. */
export const ROOM_FOR_MANY = 100;

export type VisitorOf = (request: Pick<IncomingMessage, 'headers' | 'socket'>) => Visitor;

type Believes = (address: string) => boolean;

/** As the socket and the lists below write it: `::ffff:192.0.2.1` is `192.0.2.1`, `fe80::1%en0` is `fe80::1`. */
const plain = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/iu, '').replace(/%.*$/u, '');

/** Null when one of them is neither an address nor a range. */
const within = (ranges: readonly string[]): Believes | null => {
  const list = new BlockList();
  for (const range of ranges) {
    const [, net = '', bits] = /^([^/]+)(?:\/(\d{1,3}))?$/u.exec(range) ?? [];
    const family = isIP(net) === 6 ? 'ipv6' : 'ipv4';
    try {
      if (bits === undefined) list.addAddress(net, family);
      else list.addSubnet(net, Number(bits), family);
    } catch {
      return null;
    }
  }
  return (address) => {
    const version = isIP(plain(address));
    return version !== 0 && list.check(plain(address), version === 6 ? 'ipv6' : 'ipv4');
  };
};

/** https://www.cloudflare.com/ips, read on 2026-12-31. One that is missing here counts as a visitor, like any other address. */
const isCloudflare = within([
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22', '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32',
  '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
])!;

const entryBelieves = (entry: string): Believes | null => {
  switch (entry.toLowerCase().replace(/[\s_-]+/gu, ' ')) {
    case 'own network': return isOwnNetworkAddress;
    case 'this computer': return isThisComputer;
    // ⛔ Only when the owner says so: anybody can send from there, with a visitor of their choice (a Worker that calls a server
    // not behind Cloudflare sets `CF-Connecting-IP` itself).
    case 'cloudflare': return isCloudflare;
    case 'none': return () => false;
    default: return within([entry]);
  }
};

/** `network.trusted_proxies`: words, addresses and ranges, with commas between. What cannot be read is left out, and named. */
export const readTrustedProxies = (setting: string): { believes: Believes; unread: string[] } => {
  const entries = setting.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
  const read = entries.map(entryBelieves);
  return {
    believes: (address) => read.some((believes) => believes?.(address) === true),
    unread: entries.filter((_, at) => read[at] === null),
  };
};

/** Older than the setting: whoever connects is a proxy, wherever it is, and its word for the scheme is taken as well. */
export const trustsWhoeverConnects = (): boolean =>
  ['true', '1'].includes(process.env.RECUED_RECEPTION_TRUST_PROXY?.trim() ?? '');

/** Each proxy writes the address it was reached from behind the ones it was told. So this reads from the end and stops at the
 *  first that is no proxy's: whatever stands before it the visitor may have written. */
export const createVisitorOf = (setting: () => string, whoeverConnects = false): VisitorOf => {
  let read: { setting: string; believes: Believes } | undefined;
  return ({ headers, socket }) => {
    const now = setting();
    if (read?.setting !== now) read = { setting: now, believes: readTrustedProxies(now).believes };
    const hops = (headerText(headers['x-forwarded-for']) ?? '').split(',');
    let address = socket?.remoteAddress ?? '0.0.0.0';
    let believed = whoeverConnects || read.believes(address);
    while (believed) {
      // Cloudflare names one visitor in a header of its own, also when a proxy behind it dropped the list.
      const cloudflare = isCloudflare(address);
      const hop = hopAddress((cloudflare ? headerText(headers['cf-connecting-ip']) : hops.pop()) ?? '');
      if (isIP(hop) === 0) return { address, many: true };
      address = hop;
      believed = !cloudflare && read.believes(address);
    }
    return { address, many: isCloudflare(address) };
  };
};

/** One that a visitor on the internet can have. Of IPv6 that is 2000::/3. 198.18.0.0/15 is for tests of networks, and
 *  `isPublicAddress` lets it pass for another reason. */
const isOnTheInternet = (address: string): boolean =>
  isPublicAddress(address) && (isIP(address) === 4 ? !/^198\.1[89]\./u.test(address) : /^[23][\da-f]{3}:/iu.test(address));

/** Whom a program that Recued opens to the internet is told of, or null: whoever the connection is from.
 *
 *  ⛔ Only an address on the internet. A program may let the own network in without asking, as Home Assistant can, and a proxy that
 *  passes on what it was told would bring such an address from anywhere, in whatever spelling (`::ffff:7f00:1` is this computer). */
export const visitorForPrograms = (visitorOf: VisitorOf) => (request: Parameters<VisitorOf>[0]): string | null => {
  const { address, many } = visitorOf(request);
  return !many && isOnTheInternet(plain(address)) ? plain(address) : null;
};

/** As the settings say at each visit. */
export const visitorOfSettings = (settings: Pick<RuntimeConfigStore, 'get'> = createRuntimeConfigStore({})): VisitorOf =>
  createVisitorOf(() => settings.get('network.trusted_proxies') as string, trustsWhoeverConnects());
