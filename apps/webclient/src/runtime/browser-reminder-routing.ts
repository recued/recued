import { parseBrowserApprovalLink, parseReminderLink, type BrowserPushKind } from '@recued/contracts';
import { runIndexedDbStoreRequest } from '../storage/indexed-db-key-value.js';
import type { WebclientServerProfile } from '@recued/contracts';

const DIRECTORY = { reminder: 'browser-reminders', approval: 'browser-approvals' } as const;
const LAUNCH = { reminder: '#browser-reminder/', approval: '#browser-approval/' } as const;
const CLICK_LIFETIME_MS = 60 * 60_000;
const STORE = 'clicks';
const validProfile = (id: string) => /^[A-Za-z0-9_-]{1,128}$/u.test(id);
const validStamp = (stamp: string) => /^[0-9a-f]{64}$/u.test(stamp);

export interface BrowserPushTarget {
  readonly profileId: string;
  readonly stamp: string;
}

export interface BrowserPushClick extends BrowserPushTarget {
  readonly launchHash: string;
  readonly destinationHash: string;
}

export async function browserPushTarget(profile: WebclientServerProfile): Promise<BrowserPushTarget | undefined> {
  if (!validProfile(profile.id) || !profile.webclient_token || !profile.server_public_key || !profile.pair_metadata?.instance_id) return;
  const binding = JSON.stringify([profile.server_url, profile.server_public_key, profile.pair_metadata.instance_id, profile.pair_metadata.paired_at]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(binding));
  const stamp = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return { profileId: profile.id, stamp };
}

export const browserPushScope = (app: URL, target: BrowserPushTarget, kind: BrowserPushKind): URL =>
  new URL(`${DIRECTORY[kind]}/${target.profileId}/${target.stamp}/`, app);

export function readBrowserPushScope(scope: URL): { app: URL; target: BrowserPushTarget; kind: BrowserPushKind } | undefined {
  const match = /\/browser-(reminders|approvals)\/([A-Za-z0-9_-]{1,128})\/([0-9a-f]{64})\/$/u.exec(scope.pathname);
  if (!match) return;
  const kind = match[1] === 'reminders' ? 'reminder' : 'approval';
  return { app: new URL('../../../', scope), target: { profileId: match[2]!, stamp: match[3]! }, kind };
}

const databaseName = (app: URL) => `recued-browser-reminder-clicks:${app.pathname}`;
const withClicks = async <T>(app: URL, run: (db: IDBDatabase) => Promise<T>): Promise<T> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName(app), 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => { resolve(request.result); };
    request.onerror = () => { reject(request.error); };
  });
  try { return await run(db); } finally { db.close(); }
};

export const browserPushDestinationMatches = (kind: BrowserPushKind, hash: unknown): boolean =>
  kind === 'approval' ? parseBrowserApprovalLink(hash) !== null : !!parseReminderLink(hash)?.reminder_id;

/** Only a notification click can arm this local, one-use route into a paired server. */
export async function stageBrowserPushClick(app: URL, target: BrowserPushTarget, kind: BrowserPushKind, destinationHash: string): Promise<URL> {
  if (!browserPushDestinationMatches(kind, destinationHash)) throw new Error('Invalid browser notification link.');
  const now = Date.now();
  const token = `${now}-${crypto.randomUUID()}`;
  const launchHash = LAUNCH[kind] + token;
  await withClicks(app, db => runIndexedDbStoreRequest(db, STORE, 'readwrite', store => {
    store.delete(IDBKeyRange.upperBound(`${now - CLICK_LIFETIME_MS}-\uffff`));
    return store.add({ ...target, destinationHash, launchHash } satisfies BrowserPushClick, token);
  }));
  const url = new URL(app);
  url.hash = launchHash;
  return url;
}

const browserPushLaunchKind = (hash: string): BrowserPushKind | undefined =>
  hash.startsWith(LAUNCH.reminder) ? 'reminder' : hash.startsWith(LAUNCH.approval) ? 'approval' : undefined;

export const isBrowserPushLaunch = (hash: string): boolean => browserPushLaunchKind(hash) !== undefined;
export const browserPushFallbackHash = (hash: string): string =>
  browserPushLaunchKind(hash) === 'approval' ? '#approvals' : '#data/reminder';

export async function takeBrowserPushClick(app: URL, hash: string): Promise<BrowserPushClick | undefined> {
  const kind = browserPushLaunchKind(hash);
  if (!kind) return;
  const key = hash.slice(LAUNCH[kind].length);
  if (!/^[0-9]{13}-[0-9a-f-]{36}$/u.test(key) || Number(key.slice(0, 13)) < Date.now() - CLICK_LIFETIME_MS) return;
  const click = await withClicks(app, db => runIndexedDbStoreRequest<(BrowserPushClick & { reminderHash?: string }) | undefined>(db, STORE, 'readwrite', store => {
    const request = store.get(key);
    request.addEventListener('success', () => { store.delete(key); });
    return request;
  }));
  const destinationHash = click?.destinationHash ?? click?.reminderHash;
  if (click?.launchHash === hash && validProfile(click.profileId) && validStamp(click.stamp)
    && destinationHash && browserPushDestinationMatches(kind, destinationHash)) {
    return { profileId: click.profileId, stamp: click.stamp, launchHash: hash, destinationHash };
  }
}

export const clearBrowserReminderClicks = (app: URL): Promise<void> => new Promise((resolve, reject) => {
  const request = indexedDB.deleteDatabase(databaseName(app));
  request.onsuccess = () => { resolve(); };
  request.onerror = () => { reject(request.error); };
});
