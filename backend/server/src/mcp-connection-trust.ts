import { X509Certificate } from 'node:crypto';
import { checkServerIdentity } from 'node:tls';
import { Pool } from 'undici';
import { RpcError } from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';

interface McpTlsTrust {
  origin: string;
  ca_pem: string;
}

const invalidTrust = (message: string): RpcError => new RpcError('bad_request', message);

function mcpTlsTrust(config: Record<string, unknown>): McpTlsTrust | undefined {
  const trust = config.mcp_tls;
  if (trust === undefined || trust === null) return undefined;
  if (typeof trust !== 'object' || !('origin' in trust) || !('ca_pem' in trust) ||
    typeof trust.origin !== 'string' || typeof trust.ca_pem !== 'string' ||
    trust.ca_pem.length > 8192 ||
    !/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/.test(trust.ca_pem)) {
    throw invalidTrust('The MCP setup file must contain one PEM-encoded CA certificate.');
  }
  const endpoint = typeof config.endpoint === 'string' ? URL.parse(config.endpoint) : null;
  if (endpoint?.protocol !== 'https:' || endpoint.origin !== trust.origin || endpoint.username || endpoint.password) {
    throw invalidTrust('The imported CA is for a different HTTPS origin. Import a setup file for this endpoint or use system certificate trust.');
  }
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(trust.ca_pem);
    if (!cert.ca || !cert.checkIssued(cert) || !cert.verify(cert.publicKey)) {
      throw new Error('expected a root CA');
    }
  } catch {
    throw invalidTrust('The MCP setup file must contain a valid root CA certificate.');
  }
  return { origin: endpoint.origin, ca_pem: cert.toString() };
}

/** Keep the CA attached to the connection's origin on both enrollment and edit. */
export function normalizeMcpConnectionTrust(
  kind: string,
  subtype: string | null | undefined,
  config: Record<string, unknown>,
  previous?: Record<string, unknown>,
): Record<string, unknown> {
  if (config.mcp_tls === undefined && previous?.mcp_tls === undefined) return config;
  const supported = kind === 'mcp' && (subtype ?? config.transport) === 'sse';
  if (!supported) throw invalidTrust('A private CA can be imported for an HTTPS MCP connection.');
  const trust = mcpTlsTrust({ ...config, mcp_tls: config.mcp_tls === undefined ? previous?.mcp_tls : config.mcp_tls });
  const normalized = { ...config };
  if (trust) normalized.mcp_tls = trust;
  else delete normalized.mcp_tls;
  return normalized;
}

/** Node-only fetch capability. The pool and CA belong to a single origin,
 * and closing it waits for the response body (including SSE) to settle. */
export function mcpConnectionFetch(
  row: { config_json: string },
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): typeof fetch {
  let config: Record<string, unknown> | null;
  try {
    config = JSON.parse(row.config_json);
  } catch {
    // The transport already reports malformed connection configuration.
    return fetchImpl;
  }
  if (config?.mcp_tls == null) return fetchImpl;
  const trust = mcpTlsTrust(config);
  if (!trust) return fetchImpl;
  const hostname = new URL(trust.origin).hostname.replace(/^\[(.*)\]$/, '$1');
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== trust.origin || url.username || url.password) {
      throw new IngredientError('URL_REF_INVALID', 'This MCP connection trusts its enrolled HTTPS origin.', {});
    }
    const dispatcher = new Pool(trust.origin, { connect: {
      ca: trust.ca_pem,
      rejectUnauthorized: true,
      checkServerIdentity: (_name, certificate) => checkServerIdentity(hostname, certificate),
    } });
    const options: RequestInit & { dispatcher: Pool } = {
      ...init, redirect: init?.redirect === 'error' ? 'error' : 'manual', dispatcher,
    };
    try {
      const response = await fetchImpl(input, options);
      void dispatcher.close().catch(() => {});
      return response;
    } catch (error) {
      void dispatcher.destroy().catch(() => {});
      const cause = error instanceof Error ? error.cause : undefined;
      const code = cause instanceof Error ? Reflect.get(cause, 'code') : undefined;
      if (typeof code === 'string' && /^(?:ERR_TLS_CERT_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_(?:GET_ISSUER_CERT|VERIFY_LEAF_SIGNATURE))/.test(code)) {
        throw new IngredientError('NETWORK_ERROR', 'The HTTPS certificate did not verify for this MCP endpoint. Check the URL and the imported setup file.', {});
      }
      throw error;
    }
  };
}
