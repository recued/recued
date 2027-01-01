/** Whom a visit is counted for. Nothing a request may DO hangs on it: that is `request-origin.test.ts`. */
import { RUNTIME_SCHEMA_MAP, createRuntimeConfigStore } from '@recued/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createVisitorOf, readTrustedProxies, visitorForPrograms, visitorOfSettings, type VisitorOf } from '../network/visitor.js';

const DEFAULT = RUNTIME_SCHEMA_MAP['network.trusted_proxies']!.default as string;
const ask = (of: VisitorOf, from: string | undefined, headers: Record<string, string> = {}) =>
  of({ headers, socket: { remoteAddress: from } } as unknown as Parameters<VisitorOf>[0]);
const visitor = (from: string | undefined, chain?: string, setting = DEFAULT) =>
  ask(createVisitorOf(() => setting), from, chain === undefined ? {} : { 'x-forwarded-for': chain });
const one = (address: string) => ({ address, many: false });
const many = (address: string) => ({ address, many: true });

afterEach(() => { vi.unstubAllEnvs(); });

describe('whom a visit is counted for', () => {
  it('with no proxy, for the address it comes from, whatever the visitor writes', () => {
    for (const chain of [undefined, '198.51.100.1', '127.0.0.1']) {
      expect(visitor('203.0.113.9', chain)).toEqual(one('203.0.113.9'));
      expect(visitor('2001:db8::9', chain)).toEqual(one('2001:db8::9'));
    }
  });

  it('behind a proxy on this computer or in the own network, for the visitor it names', () => {
    for (const proxy of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '192.168.1.2', '::ffff:192.168.1.2', '172.17.0.1', '100.101.102.103', 'fd00::2', 'fe80::2%en0']) {
      expect(visitor(proxy, '203.0.113.9'), proxy).toEqual(one('203.0.113.9'));
    }
    expect(visitor('127.0.0.1', '203.0.113.9:4711')).toEqual(one('203.0.113.9'));
    expect(visitor('127.0.0.1', '[2001:db8::9]:4711')).toEqual(one('2001:db8::9'));
  });

  it('⛔ by what the proxy wrote, which is the last: the visitor may have written the rest', () => {
    expect(visitor('127.0.0.1', '198.51.100.1, 203.0.113.9')).toEqual(one('203.0.113.9'));
    expect(visitor('127.0.0.1', '127.0.0.1, 192.168.1.2,203.0.113.9')).toEqual(one('203.0.113.9'));
  });

  it('behind two proxies, for the visitor the first of them named', () => {
    expect(visitor('127.0.0.1', '198.51.100.1, 203.0.113.9, 192.168.1.2')).toEqual(one('203.0.113.9'));
  });

  it('a proxy that names nobody stands for many', () => {
    for (const chain of [undefined, '', 'unknown', '203.0.113.9, unknown', '203.0.113.9,']) {
      expect(visitor('127.0.0.1', chain), chain).toEqual(many('127.0.0.1'));
    }
    expect(visitor('127.0.0.1', '192.168.1.2')).toEqual(many('192.168.1.2'));
  });

  it('a connection that is over has no address', () => {
    expect(visitor(undefined)).toEqual(one('0.0.0.0'));
  });
});

describe('Cloudflare', () => {
  const named = createVisitorOf(() => 'own network, cloudflare');
  const edges = [['173.245.48.5', { 'cf-connecting-ip': '203.0.113.9' }], ['2606:4700::5', { 'cf-connecting-ip': '203.0.113.9' }],
    ['127.0.0.1', { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9, 173.245.48.5' }]] as const;

  it('⛔ is not believed before the owner says so, for anybody can send from there; its addresses stand for many', () => {
    const of = createVisitorOf(() => DEFAULT);
    expect(edges.map(([from, headers]) => ask(of, from, headers))).toEqual([many('173.245.48.5'), many('2606:4700::5'), many('173.245.48.5')]);
  });

  it('once named, tells who visits, also when the proxy behind it dropped the list', () => {
    for (const [from, headers] of edges) expect(ask(named, from, headers), from).toEqual(one('203.0.113.9'));
    expect(ask(named, '127.0.0.1', { 'x-forwarded-for': '173.245.48.5', 'cf-connecting-ip': '203.0.113.9' })).toEqual(one('203.0.113.9'));
    expect(ask(named, '173.245.48.5')).toEqual(many('173.245.48.5'));
  });

  it('⛔ and nobody else may write in its name', () => {
    const headers = { 'cf-connecting-ip': '198.51.100.1' };
    expect(ask(named, '203.0.113.9', headers)).toEqual(one('203.0.113.9'));
    expect(ask(named, '127.0.0.1', { ...headers, 'x-forwarded-for': '203.0.113.9' })).toEqual(one('203.0.113.9'));
  });
});

describe('network.trusted_proxies', () => {
  const believed = (setting: string, ...addresses: string[]) => addresses.filter((address) => visitor(address, '203.0.113.9', setting).address === '203.0.113.9');

  it('takes words, addresses and ranges', () => {
    const all = ['127.0.0.1', '192.168.1.2', '198.51.100.7', '198.51.100.8', '::ffff:198.51.100.7', '2001:db8:1::7', '2001:db8:2::7'];
    expect(believed('own network', ...all)).toEqual(['127.0.0.1', '192.168.1.2']);
    expect(believed('this computer', ...all)).toEqual(['127.0.0.1']);
    for (const nobody of ['none', '']) expect(believed(nobody, ...all), nobody).toEqual([]);
    expect(believed('198.51.100.7', ...all)).toEqual(['198.51.100.7', '::ffff:198.51.100.7']);
    expect(believed(' This-Computer ,198.51.100.0/24, 2001:db8:1::/48', ...all)).toEqual(['127.0.0.1', '198.51.100.7', '198.51.100.8', '::ffff:198.51.100.7', '2001:db8:1::7']);
  });

  it('⛔ passes over what it cannot read, and names it', () => {
    const { believes, unread } = readTrustedProxies('this computer, my proxy, 198.51.100.0/33, 198.51.100.300, 10.0.0.0/, /8, 2001:db8::/129');
    expect(unread).toEqual(['my proxy', '198.51.100.0/33', '198.51.100.300', '10.0.0.0/', '/8', '2001:db8::/129']);
    expect(['127.0.0.1', '198.51.100.7', '10.0.0.1', '203.0.113.9'].filter(believes)).toEqual(['127.0.0.1']);
  });

  it('counts at once when it changes', () => {
    const settings = createRuntimeConfigStore({});
    const of = visitorOfSettings(settings);
    const through = () => ask(of, '192.168.1.2', { 'x-forwarded-for': '203.0.113.9' });
    expect(through()).toEqual(one('203.0.113.9'));
    settings.set('network.trusted_proxies', 'this computer');
    expect(through()).toEqual(one('192.168.1.2'));
  });
});

describe('whom a program that Recued opens to the internet is told of', () => {
  const told = (from: string, chain?: string, setting = DEFAULT) => visitorForPrograms(createVisitorOf(() => setting))(
    { headers: chain === undefined ? {} : { 'x-forwarded-for': chain }, socket: { remoteAddress: from } } as unknown as Parameters<VisitorOf>[0]);

  it('is the visitor on the internet, with a proxy and without one', () => {
    for (const proxy of ['127.0.0.1', '192.168.1.2']) expect(told(proxy, '1.1.1.1, ::ffff:8.8.8.8, 10.0.0.3'), proxy).toBe('8.8.8.8');
    expect(told('::ffff:8.8.8.8', '1.1.1.1')).toBe('8.8.8.8');
    expect(told('192.168.1.2', '2001:4860:4860::8888')).toBe('2001:4860:4860::8888');
  });

  it('⛔ never one that nobody on the internet has, whoever wrote it and however it is written', () => {
    const inside = ['127.0.0.1', '192.168.1.5', '100.101.102.103', '::1', 'fd00::5', 'fe80::5', '::ffff:127.0.0.1', '::ffff:7f00:1',
      '0:0:0:0:0:ffff:c0a8:105', '0:0:0:0:0:0:0:1', '::127.0.0.1', '::7f00:1', '64:ff9b::808:808', '0.0.0.0', '198.18.0.5', '203.0.113.9', '3fff::5'];
    for (const chain of [undefined, 'unknown', ...inside]) {
      expect(told('192.168.1.2', chain), chain).toBeNull();
      expect(told('1.1.1.1', chain ?? '', '1.1.1.1'), chain).toBeNull();
    }
  });

  it('follows the setting', () => {
    expect(told('192.168.1.2', '8.8.8.8', 'this computer')).toBeNull();
    expect(told('127.0.0.1', '8.8.8.8, 173.245.48.5')).toBeNull();
    expect(ask(createVisitorOf(() => 'own network, cloudflare'), '127.0.0.1', { 'x-forwarded-for': '173.245.48.5', 'cf-connecting-ip': '8.8.8.8' })).toEqual(one('8.8.8.8'));
  });
});

it('RECUED_RECEPTION_TRUST_PROXY believes whoever connects, and no longer what the visitor wrote', () => {
  const headers = { 'x-forwarded-for': '198.51.100.1, 203.0.113.9' };
  expect(ask(visitorOfSettings(), '198.51.100.7', headers)).toEqual(one('198.51.100.7'));
  for (const on of ['1', 'true']) {
    vi.stubEnv('RECUED_RECEPTION_TRUST_PROXY', on);
    expect(ask(visitorOfSettings(), '198.51.100.7', headers), on).toEqual(one('203.0.113.9'));
  }
});
