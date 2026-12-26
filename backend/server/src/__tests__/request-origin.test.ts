/** Whether a program on this computer sent a request: the owner may give the others fewer calls over MCP (D-426 § 10). That a request
 *  started in the owner's own network is in `d-201-webhook-own-network.test.ts`. */
import { describe, expect, it } from 'vitest';

import { requestIsFromThisComputer } from '../network/request-origin.js';

const from = (remoteAddress: string | undefined, localAddress: string | undefined, headers: Record<string, string> = {}): boolean =>
  requestIsFromThisComputer({ headers, socket: { remoteAddress, localAddress } } as unknown as Parameters<typeof requestIsFromThisComputer>[0]);

describe('a request from this computer', () => {
  it('comes from its own loopback, or from the address it has in a network', () => {
    for (const [remote, local] of [
      ['127.0.0.1', '127.0.0.1'], ['127.0.0.53', '127.0.0.1'], ['::1', '::1'], ['::ffff:127.0.0.1', '::ffff:127.0.0.1'],
      ['192.168.1.20', '192.168.1.20'], ['::ffff:192.168.1.20', '::ffff:192.168.1.20'], ['100.101.102.103', '100.101.102.103'],
    ] as const) expect(from(remote, local), `${remote} to ${local}`).toBe(true);
  });

  it('⛔ is not one from another device, nor one that came through the network of a container', () => {
    for (const [remote, local] of [
      ['192.168.1.9', '192.168.1.20'], ['100.101.102.9', '100.101.102.103'], ['203.0.113.9', '192.168.1.20'], ['fe80::1%en0', 'fe80::2%en0'],
      // What a server in a container sees of everybody outside it, the internet included.
      ['172.17.0.1', '172.17.0.2'], ['192.168.65.1', '172.17.0.2'],
      // Not a connection of the network, or one that is over.
      [undefined, undefined], ['', ''], [undefined, '127.0.0.1'],
    ] as const) expect(from(remote, local), `${remote} to ${local}`).toBe(false);
  });

  it('⛔ is not one a proxy or tunnel on this computer passes on for somebody elsewhere', () => {
    for (const header of ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip']) {
      for (const visitor of ['203.0.113.9', '192.168.1.9', '[2001:db8::1]:51622', 'unknown', '']) {
        expect(from('127.0.0.1', '127.0.0.1', { [header]: visitor }), `${header}: ${visitor}`).toBe(false);
      }
      expect(from('127.0.0.1', '127.0.0.1', { [header]: '127.0.0.1' }), header).toBe(true);
    }
    // Whoever writes this computer's own address there before the proxy adds theirs.
    expect(from('127.0.0.1', '127.0.0.1', { 'x-forwarded-for': '127.0.0.1, 203.0.113.9' })).toBe(false);
    expect(from('::1', '::1', { forwarded: 'for=127.0.0.1, for="[2001:db8::1]:4711"' })).toBe(false);
    expect(from('::1', '::1', { forwarded: 'proto=https;host=recued.example' })).toBe(false);
    expect(from('::1', '::1', { forwarded: 'for="[::1]:4711";proto=http' })).toBe(true);
    // Nor does a header bring somebody elsewhere in.
    expect(from('203.0.113.9', '192.168.1.20', { 'x-forwarded-for': '127.0.0.1' })).toBe(false);
  });
});
