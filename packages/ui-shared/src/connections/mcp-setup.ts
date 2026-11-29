import type { ConnectionFormValues } from '../connection-schemas/types.js';

export const MCP_SETUP_FILE_LIMIT = 16_384;

export function parseOfficeRoutinesMcpSetup(text: string): ConnectionFormValues {
  if (text.length > MCP_SETUP_FILE_LIMIT) throw new Error('The MCP setup file is too large.');
  const badFile = 'Choose the OfficeRoutines MCP setup file.';
  let setup: unknown;
  try {
    setup = JSON.parse(text);
  } catch {
    throw new Error(badFile);
  }
  if (!setup || typeof setup !== 'object' || !('format' in setup) || setup.format !== 'officeroutines-mcp-v1' ||
    !('endpoint' in setup) || typeof setup.endpoint !== 'string' || setup.endpoint.length > 2048 ||
    !('bearer_token' in setup) || typeof setup.bearer_token !== 'string' || !/^[0-9a-f]{64}$/i.test(setup.bearer_token) ||
    !('ca_pem' in setup) || typeof setup.ca_pem !== 'string' || setup.ca_pem.length > 8192 ||
    !/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/.test(setup.ca_pem)) {
    throw new Error(badFile);
  }
  let endpoint: URL;
  try {
    endpoint = new URL(setup.endpoint);
  } catch {
    throw new Error('Enter a complete HTTPS endpoint in the OfficeRoutines setup.');
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
    endpoint.pathname !== '/mcp' || endpoint.href.includes('?') || endpoint.href.includes('#')) {
    throw new Error('The OfficeRoutines setup file needs a complete HTTPS /mcp address.');
  }
  return {
    'config.endpoint': endpoint.href,
    'auth.type': 'bearer',
    'auth.token': setup.bearer_token,
    'config.mcp_tls': JSON.stringify({ origin: endpoint.origin, ca_pem: setup.ca_pem }),
  };
}

export function importedMcpOrigin(values: ConnectionFormValues): string | undefined {
  try {
    const trust: unknown = JSON.parse(values['config.mcp_tls'] ?? 'null');
    return trust && typeof trust === 'object' && 'origin' in trust && typeof trust.origin === 'string'
      ? trust.origin : undefined;
  } catch {
    return undefined;
  }
}
