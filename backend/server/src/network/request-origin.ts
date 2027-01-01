/** Where a request started: the address it came from, and every hop a proxy names.
 *
 *  A proxy or tunnel on this computer reaches the server from 127.0.0.1, so the socket's address alone says nothing about
 *  where a request started. A hop that cannot be read is from elsewhere. ⚠ A tunnel that names nobody (`ssh -R`, a plain
 *  TCP forward) looks like this computer itself: what hangs on these answers must be bearable for such a visitor. */

import type { IncomingMessage } from 'node:http';
import { isThisComputer } from '@recued/server-tls';
import { isOwnNetworkAddress } from './resolve-lan-address.js';

type Origin = Pick<IncomingMessage, 'headers' | 'socket'>;

export const headerText = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value.join(',') : value;

/** `192.0.2.1`, `192.0.2.1:4711`, `2001:db8::1` or `[2001:db8::1]:4711`. */
export const hopAddress = (raw: string): string => {
  const text = raw.trim().replace(/^"|"$/gu, '');
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/u.exec(text);
  if (bracketed !== null) return bracketed[1]!;
  const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/u.exec(text);
  return withPort === null ? text : withPort[1]!;
};

/** RFC 7239 `Forwarded: for=192.0.2.60;proto=http, for="[2001:db8::1]:4711"`.
 *  An element naming no `for` names no sender, which is an answer too. */
const forwardedHops = (header: string): string[] => header.split(',').map((element) => {
  const named = element.split(';')
    .map((pair) => pair.trim())
    .find((pair) => /^for=/iu.test(pair));
  return named === undefined ? '' : hopAddress(named.slice('for='.length));
});

/** Every sender a proxy names, in any of the headers they use for it. */
const namedHops = ({ headers }: Origin): string[] => {
  const hops: string[] = [];
  const chain = headerText(headers['x-forwarded-for']);
  if (chain !== undefined) hops.push(...chain.split(',').map(hopAddress));
  const forwarded = headerText(headers.forwarded);
  if (forwarded !== undefined) hops.push(...forwardedHops(forwarded));
  for (const name of ['x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip']) {
    const value = headerText(headers[name]);
    if (value !== undefined) hops.push(hopAddress(value));
  }
  return hops;
};

/** Did this request start in the owner's own network? Its own address and every
 *  hop a proxy names must be inside; one that cannot be read is outside. */
export const requestIsFromOwnNetwork = (request: Origin): boolean =>
  isOwnNetworkAddress(request.socket?.remoteAddress) && namedHops(request).every(isOwnNetworkAddress);

/** Did a program on this computer send this request? One that goes by the computer's address in the network has both ends
 *  of its connection at that address. ⚠ Never "the own network": behind Docker Desktop and some routers a visitor from the
 *  internet has an address of it. */
export const requestIsFromThisComputer = (request: Origin): boolean => {
  const { remoteAddress, localAddress } = request.socket ?? {};
  const here = (address: string): boolean => isThisComputer(address) || (address !== '' && address === localAddress);
  return remoteAddress !== undefined && here(remoteAddress) && namedHops(request).every(here);
};
