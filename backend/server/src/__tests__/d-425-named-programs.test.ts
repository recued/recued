/** D-425 — names that open another program, put together from the parts the
 *  server uses: the names in the database, the coordinator and the exposure
 *  machine, with a real program listening on this computer. */

import Database from 'better-sqlite3';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import { createServer as createSecureServer, request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { PATH_ROLES, type PathResolution, type PathRole } from '@recued/contracts';
import { createCertChainHolder, type PathListenerStatus, type ProgramVisitor, type ReceptionPrograms, type StaffPrograms } from '@recued/server-tls';
import { selfSigned } from '../../../../packages/server-tls/src/__tests__/helpers/self-signed.js';
import {
  DEFAULT_EXPOSURE_STATE,
  createExposureStateMachine,
  createInMemoryExposureStore,
} from '../exposure/index.js';
import { createHostnameSniBindingLookup, createNamedPrograms } from '../hostname/index.js';
import {
  createProductionPathListenerCoordinator,
  type ProductionPathListenerCoordinator,
} from '../network/path-listener-coordinator.js';
import { visitorForPrograms, visitorOfSettings } from '../network/visitor.js';
import { createHostnameRegistryStore } from '../storage/hostname-registry.js';
import { createReceptionProgramStore } from '../storage/reception-program-store.js';

const NAME = 'customers.example.test';
const RECUED = 'recued.example.test';
const own = selfSigned(NAME);

const grid = (publicRoles: PathRole[]): Record<PathRole, PathResolution> =>
  Object.fromEntries(PATH_ROLES.map((role) => [role, { lan: role === 'health', public: publicRoles.includes(role) }])) as
    Record<PathRole, PathResolution>;

const running: ProductionPathListenerCoordinator[] = [];
const programs: Server[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((one) => one.stop()));
  for (const one of programs.splice(0)) { one.closeAllConnections(); one.close(); }
});

const program = async (): Promise<{ port: number; seen: IncomingHttpHeaders[] }> => {
  const seen: IncomingHttpHeaders[] = [];
  const server = createServer((req, res) => { seen.push(req.headers); res.end(`the program, ${req.url!}`); });
  programs.push(server);
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return { port: (server.address() as AddressInfo).port, seen };
};

const serve = async (publicRoles: PathRole[] = [], reception?: ReceptionPrograms, staff_programs?: StaffPrograms, program_visitor?: ProgramVisitor) => {
  const names = createHostnameRegistryStore(new Database(':memory:'));
  let statuses: PathListenerStatus[] = [];
  const coordinator = createProductionPathListenerCoordinator({
    handlers: {
      health: (_req, res) => { res.end('Recued'); },
      reception: (_req, res) => { res.writeHead(404).end('Reception'); },
    },
    upgradeHandlers: {},
    cert_chain: createCertChainHolder(null),
    hostname_binding_lookup: createHostnameSniBindingLookup(names),
    tls_domain_lookup: () => ({ domain: NAME, source: 'byo_upload', fingerprint: '', expires_at: 0, ...own }),
    named_programs: createNamedPrograms(names),
    ...(reception ? { reception_programs: reception } : {}),
    ...(staff_programs ? { staff_programs } : {}),
    ...(program_visitor ? { program_visitor } : {}),
    lan_port: 0,
    public_port: 0,
    on_applied: (now) => { statuses = now; },
  });
  running.push(coordinator);
  const machine = createExposureStateMachine({
    store: createInMemoryExposureStore({ ...DEFAULT_EXPOSURE_STATE, resolution: grid(publicRoles) }),
    listener: coordinator,
    effects: { recordAudit: async () => undefined, broadcast: async () => undefined },
    ddns: { isConfigured: async () => true },
    bind_addresses: { lan: '127.0.0.1', public: '127.0.0.1' },
  });
  await machine.reapply();
  const of = (listener: 'lan' | 'public') => statuses.find((one) => one.listener === listener)!;
  return { names, machine, lan: () => of('lan'), door: () => of('public') };
};

const visit = (port: number, name = NAME, secure = false, path = '/health', headers: Record<string, string> = {}): Promise<string> =>
  new Promise((resolve, reject) => {
    const req = (secure ? httpsRequest : httpRequest)({
      host: '127.0.0.1', port, path, agent: false, headers: { host: name, ...headers },
      ...(secure ? { servername: name, ca: own.cert_pem } : {}),
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (part: string) => { text += part; });
      res.on('end', () => resolve(`${String(res.statusCode)} ${text}`));
    });
    req.on('error', reject);
    req.end();
  });

const NAMED = {
  hostname: NAME, server_identity_id: 'server-1', cert_source: 'byo_uploaded',
  ownership_status: 'verified', enabled: true,
} as const;

describe('D-426 — the path shares Reception’s public switch', () => {
  it('follows the live list and pause switch, on the public port only, after checking the name', async () => {
    const { port, seen } = await program();
    const store = createReceptionProgramStore(new Database(':memory:'));
    const word = 'shop';
    const path = '/reception/shop/orders';
    let paused = false;
    store.set({ word, port });
    const { names, machine, lan, door } = await serve([], { portFor: store.portFor, isPaused: () => paused });
    const expose = (enabled: boolean) => machine.setPathResolution({
      path: 'reception', resolution: { lan: true, public: enabled }, changed_by_client_id: 'owner',
    });
    expect(door().listening).toBe(false);
    names.upsert(NAMED);
    names.setProgramPort(NAME, port);
    await machine.rebind();
    const at = door().port;
    const visitPath = () => visit(at, RECUED, false, path);
    expect(await visitPath()).toMatch(/^404 /);
    await expose(true);
    expect(await visit(lan().port, RECUED, false, path)).toBe('404 Reception');
    // A word reserved by a later release still belongs to Reception.
    store.set({ word: 'approve', port });
    expect(await visit(at, RECUED, false, '/reception/approve/')).toBe('404 Reception');
    expect(await visitPath()).toBe('200 the program, /orders');
    paused = true;
    expect(await visitPath()).toMatch(/^503 /);
    expect(await visit(at, NAME, true, path)).toBe(`200 the program, ${path}`);
    paused = false;
    names.setProgramPort(NAME, null);
    expect(await visit(at, NAME, true, path)).toBe('200 the program, /orders');
    expect(seen.at(-1)).toMatchObject({ 'x-forwarded-prefix': '/reception/shop', 'x-forwarded-proto': 'https' });
    store.disableAll();
    expect(await visitPath()).toBe('404 Reception');
    store.set({ word, port: lan().port, enabled: true });
    expect(await visitPath()).toMatch(/^502 [\s\S]*not open right now/);
    store.set({ word, port });
    expect(await visitPath()).toBe('200 the program, /orders');
    names.setProgramPort(NAME, port);
    await expose(false);
    expect(await visitPath()).toMatch(/^404 /);
    expect(await visit(at, NAME, false, path)).toBe(`200 the program, ${path}`);
  });
});

describe('a name that opens another program', () => {
  it('opens the public port when nothing of Recued is public, and closes it again with the last one', async () => {
    const { port } = await program();
    const { names, machine, lan, door } = await serve();
    const lanPort = lan().port;
    expect(door().listening).toBe(false);

    names.upsert(NAMED);
    await machine.rebind();
    expect(door().listening).toBe(false);

    names.setProgramPort(NAME, port);
    await machine.rebind();
    expect(door().listening).toBe(true);
    expect(await visit(door().port, NAME, false, '/orders?id=7')).toBe('200 the program, /orders?id=7');
    // Recued has not made anything public by it.
    expect(await visit(door().port, RECUED)).toMatch(/^404 /);

    names.setProgramPort(NAME, null);
    await machine.rebind();
    expect(door().listening).toBe(false);
    // The owner's own way in was never touched.
    expect(lan().port).toBe(lanPort);
  });

  it('is served over https with its own certificate, and the program hears so', async () => {
    const { port, seen } = await program();
    const { names, machine, door } = await serve();
    names.upsert(NAMED);
    names.setProgramPort(NAME, port);
    await machine.rebind();
    expect(await visit(door().port, NAME, true)).toBe('200 the program, /health');
    expect(seen[0]).toMatchObject({ host: NAME, 'x-forwarded-proto': 'https', 'x-forwarded-host': NAME });
  });

  it('hears who visits as Recued counts them, behind a proxy too', async () => {
    const { port, seen } = await program();
    const { names, machine, door } = await serve([], undefined, undefined, visitorForPrograms(visitorOfSettings()));
    names.upsert(NAMED);
    names.setProgramPort(NAME, port);
    await machine.rebind();
    await visit(door().port, NAME, false, '/', { 'x-forwarded-for': '1.1.1.1, 8.8.8.8, 192.168.1.2' });
    expect(seen[0]!['x-forwarded-for']).toBe('8.8.8.8');
  });

  it('is asked for by visitors from the internet only: the owner\'s own port does not choose by name', async () => {
    const { port } = await program();
    const { names, machine, lan, door } = await serve(['health']);
    names.upsert(NAMED);
    names.setProgramPort(NAME, port);
    await machine.rebind();
    expect(await visit(lan().port)).toBe('200 Recued');
    expect(await visit(door().port)).toBe('200 the program, /health');
    expect(await visit(door().port, RECUED)).toBe('200 Recued');
  });

  it('stops opening the program the moment the name is switched off, unproven or gone', async () => {
    const { port } = await program();
    const { names, machine, door } = await serve(['health']);
    names.upsert(NAMED);
    names.setProgramPort(NAME, port);
    await machine.rebind();
    const opens = async (): Promise<string> => visit(door().port);
    expect(await opens()).toBe('200 the program, /health');
    names.setEnabled(NAME, false);
    expect(await opens()).toBe('200 Recued');
    names.setEnabled(NAME, true);
    expect(await opens()).toBe('200 the program, /health');
    names.setOwnership({ hostname: NAME, status: 'failed' });
    expect(await opens()).toBe('200 Recued');
    names.setOwnership({ hostname: NAME, status: 'verified' });
    names.remove(NAME);
    expect(await opens()).toBe('200 Recued');
  });

  it('never leads into the port of the owner\'s own network', async () => {
    const { names, machine, lan, door } = await serve();
    names.upsert(NAMED);
    names.setProgramPort(NAME, lan().port);
    await machine.rebind();
    expect(await visit(lan().port)).toBe('200 Recued');
    expect(await visit(door().port)).toMatch(/^502 [\s\S]*not open right now/);
  });
});

it('serves staff on one TLS name while Reception is closed and sends only the app device to the authenticated listener', async () => {
  const secret = '12'.repeat(32);
  let paused = false, enabled = true, expected = secret;
  const seen: IncomingHttpHeaders[] = [];
  const local = createSecureServer({
    ciphers: 'PSK-AES256-GCM-SHA384', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
    pskCallback: (_socket, id) => id === 'workshop' ? Buffer.from(expected, 'hex') : null,
  }, (req, res) => {
    seen.push(req.headers);
    res.setHeader('set-cookie', 'wrong=1; Path=/');
    res.setHeader('x-workshop-device', 'b'.repeat(70));
    res.end(req.url);
  });
  programs.push(local);
  await new Promise<void>((done) => { local.listen(0, '127.0.0.1', done); });
  const port = (local.address() as AddressInfo).port;
  const { door, names, lan, machine } = await serve([], undefined, {
    any: () => enabled, isPaused: () => paused,
    target: (host, word) => enabled && host === NAME && word === 'photos' ? { port, secret, id: 'a' } : null,
  });
  names.upsert(NAMED);
  const at = door().port;
  const base = '/staff/photos/';
  const cookie = 'recued=private; __Secure-workshop-photos=' + 'a'.repeat(64);
  const ask = (path: string, given = cookie, post = false) => new Promise<[number, string, IncomingHttpHeaders]>((done, fail) => {
    const req = httpsRequest({ host: '127.0.0.1', servername: NAME, ca: own.cert_pem, port: at, path, agent: false,
      method: post ? 'POST' : 'GET', headers: { host: NAME, origin: 'https://' + NAME, cookie: given,
        authorization: 'private', 'x-forwarded-host': 'private' } }, (res) => {
      let text = '';
      res.on('data', (b: Buffer) => { text += b.toString(); });
      res.on('end', () => done([res.statusCode!, text, res.headers]));
    });
    req.on('error', fail);
    req.end();
  });
  const missing = (await ask('/missing')).slice(0, 2);
  for (const path of ['/staff', '/staff/', '/staffshop', '/staff/other/', base + '../setup', '/reception/photos']) {
    expect((await ask(path)).slice(0, 2)).toEqual(missing);
  }
  expect((await ask(base, '')).slice(0, 2)).toEqual(missing);
  expect(await visit(at, NAME, false, base)).toMatch(/^404 /);
  expect(await visit(lan().port, NAME, false, base)).toMatch(/^404 /);
  expect(seen).toHaveLength(0);
  const [status, path, headers] = await ask(base + 'api/me?x=1');
  expect([status, path]).toEqual([200, '/api/me?x=1']);
  expect(seen[0]['x-workshop-device']).toBe('a'.repeat(64));
  for (const field of ['authorization', 'cookie', 'x-forwarded-host']) expect(seen[0][field]).toBeUndefined();
  expect(headers['set-cookie']).toBeUndefined();
  expect(headers['x-workshop-device']).toBeUndefined();
  const paired = await ask(base + '?pair=' + 'c'.repeat(32), '', true);
  expect(paired[2]['set-cookie']).toEqual([expect.stringContaining('; Path=/staff/photos; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict')]);
  paused = true;
  expect((await ask(base)).slice(0, 2)).toEqual(missing);
  paused = false;
  expected = '34'.repeat(32);
  expect((await ask(base)).slice(0, 2)).toEqual(missing);
  expect(seen).toHaveLength(2);
  enabled = false;
  await machine.rebind();
  expect(door().listening).toBe(false);
});
