/** D-418 — the connection calls that may start a local MCP server's program. The server gives it `MCP_PROGRAM_START_MS`.
 *  The page has to wait longer than that, or it tells the owner of a failure while the server is still at work. */

import { MCP_PROGRAM_START_MS, type Conn, type ConnectionKind, type RpcCallOptions, type ServerRpcRegistry } from '@recued/contracts';
import type {
  ConnectionsEnrollCaller,
  ConnectionsMcpPackCommitCaller,
  ConnectionsMcpPackPreviewCaller,
  ConnectionsProbeCaller,
  ConnectionsRotateCredentialsCaller,
} from '../settings/connections-enroll-panel.js';

export interface ConnectionCheckCallers {
  readonly enroll: ConnectionsEnrollCaller;
  readonly rotateCredentials: ConnectionsRotateCredentialsCaller;
  readonly probe: ConnectionsProbeCaller;
  readonly mcpPackPreview: ConnectionsMcpPackPreviewCaller;
  readonly mcpPackCommit: ConnectionsMcpPackCommitCaller;
}

const waitFor = ({ kind }: { kind: ConnectionKind }): RpcCallOptions | undefined =>
  kind === 'mcp' ? { timeout: MCP_PROGRAM_START_MS + 30_000 } : undefined;

export const createConnectionCheckCallers = (call: Conn<ServerRpcRegistry>): ConnectionCheckCallers => ({
  enroll: (args) => call('collection.connection.enroll', args, waitFor(args)),
  rotateCredentials: (args) => call('collection.connection.rotateCredentials', args, waitFor(args)),
  probe: (args) => call('collection.connection.probe', args, waitFor(args)),
  mcpPackPreview: (args) => call('collection.connection.mcpPackPreview', args, waitFor(args)),
  mcpPackCommit: (args) => call('collection.connection.mcpPackCommit', args, waitFor(args)),
});
