import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createConnectionMcpHandler } from '@recued/ingredients';
import { mcpConnectionFetch, normalizeMcpConnectionTrust } from '../mcp-connection-trust.js';

const opensslAvailable = spawnSync('openssl', ['version']).status === 0;

/** A self-signed root CA for `localhost`, which the test's HTTPS server also uses as its own certificate. */
const makeRootCa = (directory: string): { ca: string; key: Buffer } => {
  const conf = join(directory, 'openssl.cnf');
  const cert = join(directory, 'ca.crt');
  const key = join(directory, 'ca.key');
  writeFileSync(conf, `[req]
distinguished_name = dn
prompt = no
x509_extensions = cert
[dn]
CN = localhost
[cert]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,digitalSignature
subjectAltName = DNS:localhost
`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
    '-nodes', '-config', conf, '-keyout', key, '-out', cert, '-days', '1'], { stdio: 'pipe' });
  return { ca: readFileSync(cert, 'utf8'), key: readFileSync(key) };
};

it.runIf(opensslAvailable)('uses an imported CA only for its enrolled HTTPS origin and verifies the URL hostname', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'recued-mcp-ca-'));
  const seen: Array<string | undefined> = [];
  try {
    const { ca, key } = makeRootCa(directory);
    const server = createServer({ key, cert: ca }, (req, res) => {
      seen.push(req.headers.authorization);
      res.end('MCP');
    });
    const listening = once(server, 'listening');
    server.listen(0, '127.0.0.1');
    await listening;
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Missing test HTTPS port');
      const endpoint = `https://localhost:${addr.port}/mcp`;
      const ipEndpoint = `https://127.0.0.1:${addr.port}/mcp`;
      const configFor = (url: string) => normalizeMcpConnectionTrust('mcp', 'sse', {
        endpoint: url, mcp_tls: { origin: new URL(url).origin, ca_pem: ca },
      });
      const config = configFor(endpoint);
      const scoped = mcpConnectionFetch({ config_json: JSON.stringify(config) });
      const init = { headers: { Authorization: 'Bearer test-credential' }, signal: AbortSignal.timeout(2500) };
      expect(await (await scoped(endpoint, init)).text()).toBe('MCP');
      await expect(scoped(ipEndpoint, init)).rejects.toMatchObject({ code: 'URL_REF_INVALID' });
      const wrongName = mcpConnectionFetch({ config_json: JSON.stringify(configFor(ipEndpoint)) });
      await expect(wrongName(ipEndpoint, init)).rejects.toThrow('HTTPS certificate did not verify');
      await expect(mcpConnectionFetch({ config_json: JSON.stringify({ endpoint }) })(endpoint, init))
        .rejects.toThrow();
      expect(seen).toEqual(['Bearer test-credential']);
      expect(normalizeMcpConnectionTrust('mcp', 'sse', { endpoint }, config)).toEqual(config);
      expect(() => normalizeMcpConnectionTrust('mcp', 'sse', { endpoint: ipEndpoint }, config))
        .toThrow('different HTTPS origin');
      expect(normalizeMcpConnectionTrust('mcp', 'sse', { endpoint, mcp_tls: null }, config)).toEqual({ endpoint });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
}, 10_000);

it.runIf(opensslAvailable)('runs an MCP tool call through the imported CA, and the same call without it never reaches the server', async () => {
  // The handler the executor composes (`wire-executor-config.ts`), with the fetch this module gives it: the
  // MCP handshake and the call travel over real TLS that only the imported CA verifies.
  const directory = mkdtempSync(join(tmpdir(), 'recued-mcp-ca-'));
  const methods: string[] = [];
  const credentials = new Set<string | undefined>();
  try {
    const { ca, key } = makeRootCa(directory);
    const server = createServer({ key, cert: ca }, async (req, res) => {
      let body = '';
      for await (const chunk of req) body += String(chunk);
      credentials.add(req.headers.authorization);
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      const message = JSON.parse(body) as { id?: number; method?: string };
      methods.push(message.method ?? '');
      const answer = (status: number, payload: unknown, headers: Record<string, string> = {}): void => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(payload));
      };
      if (message.method === 'server/discover') {
        answer(400, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Bad Request: No valid session ID provided' } });
      } else if (message.method === 'initialize') {
        answer(200, {
          jsonrpc: '2.0', id: message.id,
          result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'office', version: '1' } },
        }, { 'mcp-session-id': 'SESSION-1' });
      } else if (message.method === 'tools/call') {
        answer(200, { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'from the private HTTPS server' }] } });
      } else {
        res.writeHead(202).end();
      }
    });
    const listening = once(server, 'listening');
    server.listen(0, '127.0.0.1');
    await listening;
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Missing test HTTPS port');
      const endpoint = `https://localhost:${addr.port}/mcp`;
      const row = (config: Record<string, unknown>, name: string) => ({
        pk: `mcp:${name}`, kind: 'mcp', name, display_name: name, subtype: 'sse',
        config_json: JSON.stringify(config), auth_ciphertext: 'opaque', enrolled_at: 1, updated_at: 1,
      });
      const call = { slug: 'connection', risk_tier: 'read', input: {}, output: {} };
      const handler = createConnectionMcpHandler({
        decodeAuth: async () => ({ type: 'bearer', token: 'test-credential' }),
        fetchForConnection: mcpConnectionFetch,
      });

      const trusted = normalizeMcpConnectionTrust('mcp', 'sse', {
        transport: 'sse', endpoint, mcp_tls: { origin: new URL(endpoint).origin, ca_pem: ca },
      });
      const out = await handler(row(trusted, 'office') as never, { tool: 'officeroutines_help' }, call as never);
      expect(out).toMatchObject({ status: 'ok', result: { content: [{ type: 'text', text: 'from the private HTTPS server' }] } });
      expect(methods).toEqual(expect.arrayContaining(['initialize', 'tools/call']));
      expect([...credentials]).toEqual(['Bearer test-credential']);

      // The same endpoint with no imported CA meets the system's trust store, and TLS fails before HTTP.
      const before = methods.length;
      await expect(handler(row({ transport: 'sse', endpoint }, 'office-plain') as never, { tool: 'officeroutines_help' }, call as never))
        .rejects.toThrow();
      expect(methods.length).toBe(before);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
}, 15_000);
