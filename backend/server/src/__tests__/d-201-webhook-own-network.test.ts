/** D-201 Slice 10CC — which addresses in the owner's own network a webhook is
 *  offered, and whether a message started there. The intake itself is in
 *  `d-201-webhook-profile-listener.test.ts`, the card's view in
 *  `d-201-webhook-ingress-handler.test.ts`. */
import { describe, expect, it } from 'vitest';
import {
  ownNetworkWebhookAddresses,
  ownNetworkWebhookAddressStands,
  type OwnNetworkWebhookFacts,
} from '../webhook-own-network.js';
import { requestIsFromOwnNetwork } from '../network/request-origin.js';
import { startServer } from '../server.js';

const ID = 'opaquePublicId_0123456789abcdef0';
const home: OwnNetworkWebhookFacts = {
  listener: { port: 7777, bind_address: '0.0.0.0' },
  lan_address: '192.168.1.20',
  interface_addresses: ['192.168.1.20', '100.101.102.103'],
  in_container: false,
  set_by_owner: [],
};
const offered = (facts: Partial<OwnNetworkWebhookFacts>): string[] =>
  ownNetworkWebhookAddresses({ ...home, ...facts }, ID)
    .map((one) => `${one.kind} ${one.url.replace(`/v1/webhooks/${ID}`, '')}`);

describe('D-201 Slice 10CC — the addresses a webhook has in the own network', () => {
  it('offers the network address, a private link and this computer, each with the webhook’s own path', () => {
    expect(ownNetworkWebhookAddresses(home, ID)).toEqual([
      { url: `http://192.168.1.20:7777/v1/webhooks/${ID}`, kind: 'network' },
      { url: `http://100.101.102.103:7777/v1/webhooks/${ID}`, kind: 'private_link' },
      { url: `http://127.0.0.1:7777/v1/webhooks/${ID}`, kind: 'computer' },
    ]);
  });

  it('offers only what the LAN listener answers on', () => {
    expect(offered({ listener: { port: 7777, bind_address: '192.168.1.20' } }))
      .toEqual(['network http://192.168.1.20:7777']);
    expect(offered({ listener: { port: 7777, bind_address: '100.101.102.103' } }))
      .toEqual(['private_link http://100.101.102.103:7777']);
    expect(offered({ listener: { port: 7777, bind_address: '127.0.0.1' } }))
      .toEqual(['computer http://127.0.0.1:7777']);
    expect(offered({ listener: null })).toEqual([]);
  });

  it('never offers an address the internet can reach', () => {
    // A rented server: its "LAN" address is a public one.
    expect(offered({ lan_address: '203.0.113.7', interface_addresses: ['203.0.113.7'] }))
      .toEqual(['computer http://127.0.0.1:7777']);
  });

  it('offers no container-only address, and an address the owner set comes first', () => {
    const container = { in_container: true, lan_address: '172.17.0.2', interface_addresses: ['172.17.0.2'] };
    expect(offered(container)).toEqual(['computer http://127.0.0.1:7777']);
    expect(offered({ ...container, set_by_owner: ['http://nas.local:7777/'] }))
      .toEqual(['set_by_owner http://nas.local:7777', 'computer http://127.0.0.1:7777']);
    // The same range outside a container is an office network.
    expect(offered({ lan_address: '172.17.0.2', interface_addresses: ['172.17.0.2'] }))
      .toEqual(['network http://172.17.0.2:7777', 'computer http://127.0.0.1:7777']);
  });

  it('takes from the owner a plain http address only, with no credentials, query or fragment', () => {
    expect(offered({
      listener: null,
      set_by_owner: [
        'https://recued.example',
        'http://name@nas.local:7777',
        'http://:word@nas.local:7777',
        'http://nas.local:7777?x=1',
        'http://nas.local:7777#x',
        'not an address',
        'http://nas.local:7777/recued/',
      ],
    })).toEqual(['set_by_owner http://nas.local:7777/recued']);
  });

  it('an address still stands while this computer has it and the listener answers on it', () => {
    const stands = (facts: Partial<OwnNetworkWebhookFacts>, base: string): boolean =>
      ownNetworkWebhookAddressStands({ ...home, ...facts }, ID, `${base}/v1/webhooks/${ID}`);
    expect(stands({}, 'http://192.168.1.20:7777')).toBe(true);
    // A cable and Wi-Fi: the first choice moved, and both still answer.
    expect(stands({
      lan_address: '192.168.1.31',
      interface_addresses: ['192.168.1.20', '192.168.1.31'],
    }, 'http://192.168.1.20:7777')).toBe(true);
    // The router gave this computer another address.
    expect(stands({
      lan_address: '192.168.1.31',
      interface_addresses: ['192.168.1.31'],
    }, 'http://192.168.1.20:7777')).toBe(false);
    expect(stands({ listener: { port: 7778, bind_address: '0.0.0.0' } }, 'http://192.168.1.20:7777'))
      .toBe(false);
    expect(stands({ listener: { port: 7777, bind_address: '127.0.0.1' } }, 'http://192.168.1.20:7777'))
      .toBe(false);
    expect(stands({ listener: null }, 'http://192.168.1.20:7777')).toBe(false);
  });
});

describe('D-201 Slice 10CC — did a message start in the own network?', () => {
  const from = (
    remoteAddress: string | undefined,
    headers: Record<string, string | string[]> = {},
  ): boolean => requestIsFromOwnNetwork({
    headers,
    socket: { remoteAddress },
  } as unknown as Parameters<typeof requestIsFromOwnNetwork>[0]);

  it('goes by the sender’s own address when no proxy names one', () => {
    for (const inside of [
      '127.0.0.1', '::1', '192.168.1.9', '10.0.0.4', '172.20.1.1', '169.254.3.4',
      '100.101.102.103', '::ffff:192.168.1.9', 'fe80::1%en0', 'fd12:3456::1',
    ]) expect(from(inside), inside).toBe(true);
    for (const outside of [
      '203.0.113.9', '8.8.8.8', '172.32.0.1', '100.128.0.1', '::ffff:203.0.113.9',
      '2001:db8::1', '2a00:1450::1', 'localhost', '', undefined,
    ]) expect(from(outside), String(outside)).toBe(false);
  });

  it('⛔ a message from the internet through a proxy or tunnel on this computer is outside', () => {
    // The tunnel reaches the LAN listener from 127.0.0.1.
    const outside: Array<Record<string, string>> = [
      { 'x-forwarded-for': '203.0.113.9' },
      { 'x-forwarded-for': '192.168.1.9, 203.0.113.9' },
      { 'x-forwarded-for': '203.0.113.9, 192.168.1.9' },
      { 'x-forwarded-for': '203.0.113.9:51622' },
      { 'x-forwarded-for': '[2001:db8::1]:51622' },
      { 'x-forwarded-for': 'unknown' },
      { 'x-forwarded-for': '' },
      { 'cf-connecting-ip': '203.0.113.9' },
      { 'x-real-ip': '203.0.113.9' },
      { 'true-client-ip': '203.0.113.9' },
      { 'x-client-ip': '203.0.113.9' },
      { forwarded: 'for=203.0.113.9;proto=https' },
      { forwarded: 'for="[2001:db8::1]:4711"' },
      { forwarded: 'proto=https;host=recued.example' },
      { forwarded: 'for=192.168.1.9, for=203.0.113.9' },
      // One header inside does not speak for the other.
      { 'x-forwarded-for': '192.168.1.9', 'x-real-ip': '203.0.113.9' },
    ];
    for (const headers of outside) {
      expect(from('127.0.0.1', headers), JSON.stringify(headers)).toBe(false);
    }
  });

  it('a message from the own network through the owner’s own proxy is inside', () => {
    const inside: Array<Record<string, string>> = [
      { 'x-forwarded-for': '192.168.1.9' },
      { 'x-forwarded-for': '192.168.1.9:51622, 127.0.0.1' },
      { 'x-forwarded-for': '192.168.1.9', 'x-real-ip': '192.168.1.9' },
      { forwarded: 'for=192.168.1.9;proto=http;by=192.168.1.20' },
      { forwarded: 'For="[fd12:3456::1]:4711"' },
    ];
    for (const headers of inside) {
      expect(from('192.168.1.2', headers), JSON.stringify(headers)).toBe(true);
    }
    // A proxy inside does not bring an outside sender in.
    expect(from('203.0.113.9', { 'x-forwarded-for': '192.168.1.9' })).toBe(false);
  });

  // Without it the intake cannot tell the LAN from the internet, and takes
  // neither.
  it('the server tells the intake which listener the message came in on', async () => {
    const seen: Array<string | undefined> = [];
    const server = await startServer(0, {
      webhookProfileListener: async (_request, response, publicId, listener) => {
        seen.push(publicId, listener);
        response.end();
      },
    });
    try {
      await fetch(`http://127.0.0.1:${String(server.port)}/v1/webhooks/${ID}`, { method: 'POST' });
      expect(seen).toEqual([ID, 'lan']);
    } finally {
      await server.close();
    }
  });
});
