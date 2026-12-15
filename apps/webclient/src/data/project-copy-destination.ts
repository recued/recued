import { RpcError, type ProjectCopyImportRequest, type ProjectCopyResult, type WebclientServerProfile } from '@recued/contracts';
import type { WebclientProfileStore } from '../storage/local-store.js';
import type { WebclientTokenStore } from '../storage/token-store.js';
import { defaultProfileLabel } from '../storage/server-profiles.js';
import { createBrowserWebclientTransport } from '../realtime/browser-transport.js';
import { verifyPassportCertAttestation, verifyPassportIdentity } from '../realtime/cert-pin.js';
import { createWebclientRpcConn } from '../realtime/rpc-conn.js';
import { createWebclientWsClient } from '../realtime/ws-client.js';

export interface ProjectCopyDestination {
  readonly id: string;
  readonly label: string;
  readonly pairing: string;
}

const pairing = (profile: WebclientServerProfile): string => JSON.stringify([
  profile.server_url, profile.server_public_key, profile.pair_metadata?.paired_at, profile.pair_metadata?.instance_id,
]);

export const matchesProjectCopyDestination = (profile: WebclientServerProfile | undefined, destination: ProjectCopyDestination): boolean =>
  profile?.id === destination.id && !!profile.webclient_token && !!profile.server_public_key && pairing(profile) === destination.pairing;

const IMPORT = 'work_entity.project.copy.import';
const CONNECT_TIMEOUT_MS = 10_000;

export const createProjectCopyDestinationClient = (profiles: WebclientProfileStore, tokens: WebclientTokenStore, sourceId: string) => ({
  async destinations(): Promise<ProjectCopyDestination[]> {
    const roster = await profiles.listProfiles();
    return roster.filter(profile => profile.id !== sourceId && profile.server_url && profile.server_public_key && profile.webclient_token)
      .map(profile => {
        const host = defaultProfileLabel(profile.server_url);
        const label = profile.label.trim();
        return { id: profile.id, label: label && label !== host ? `${label} (${host})` : host, pairing: pairing(profile) };
      });
  },

  async create(destination: ProjectCopyDestination, request: ProjectCopyImportRequest): Promise<ProjectCopyResult> {
    const readProfile = async () => {
      const profile = (await profiles.listProfiles()).find(row => row.id === destination.id);
      if (!profile?.webclient_token || !profile.server_public_key || !matchesProjectCopyDestination(profile, destination)) {
        throw new RpcError('resource_changed', 'The destination pairing changed. Check the saved server before trying again.', 409);
      }
      return { url: profile.server_url, key: profile.server_public_key, token: profile.webclient_token, pins: profile.cert_pin_state };
    };
    const target = await readProfile();
    let retired = false;
    const ws = createWebclientWsClient({
      transport: createBrowserWebclientTransport(),
      resolveServerUrl: async () => target.url,
      resolveBearer: async () => {
        const plaintext = await tokens.unwrap(target.token, {
          token_id: target.token.token_id, server_url: target.url, server_public_key: target.key,
        });
        if (retired) throw new RpcError('server_offline', 'The destination connection attempt ended.');
        return `${target.token.token_id}.${plaintext}`;
      },
      queue_on_send_error: false,
    });
    const conn = createWebclientRpcConn({
      ws,
      nonReplayMethods: new Set([IMPORT]),
      connectionStatus: {
        status: () => ws.state() === 'connected' ? 'connected' : 'offline',
        onStatus: listener => ws.onState(state => listener(state === 'connected' ? 'connected' : 'offline')),
      },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let connected = false;
    let disconnected = false;
    const detach = ws.onState(state => {
      if (state === 'connected') connected = true;
      else if (connected) disconnected = true;
    });
    try {
      await Promise.race([ws.connect(), new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new RpcError('server_offline', 'The destination did not connect.')), CONNECT_TIMEOUT_MS);
      })]);
      clearTimeout(timer);
      if (ws.state() !== 'connected') {
        if (ws.state() === 'reauth_required') throw new RpcError('unauthorized', 'The destination needs to be paired again.', 401);
        throw new RpcError('server_offline', 'The destination could not be reached.');
      }
      const { passport } = await conn.call('passport.fetch', undefined);
      const verified = target.pins
        ? (await verifyPassportCertAttestation(passport, target.key, target.pins, Date.now())).ok
        : await verifyPassportIdentity(passport, target.key, Date.now()) === undefined;
      if (!verified) throw new RpcError('unavailable', 'The destination did not prove its saved identity.');
      await readProfile();
      if (disconnected || ws.state() !== 'connected') throw new RpcError('connection_lost', 'The connection to the destination dropped.');
      return await conn.call(IMPORT, request);
    } finally {
      retired = true;
      clearTimeout(timer);
      detach();
      conn.dispose();
      await ws.disconnect().catch(() => undefined);
    }
  },
});
