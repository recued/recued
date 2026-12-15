import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { browserApprovalReference } from '@recued/contracts';
import { browserPushSupported, prepareBrowserPushClick, serviceWorkerOf } from '../runtime/browser-reminder-device.js';
import { browserPushScope, browserPushTarget, stageBrowserPushClick } from '../runtime/browser-reminder-routing.js';
import { createInMemoryWebclientLocalStore } from '../storage/local-store.js';

const pairing = (instance: string) => ({
  server_public_key: `key-for-${instance}`,
  pair_metadata: {
    paired_at: 1000, instance_id: instance, server_passport_fingerprint: instance, server_handle_at_pair: instance,
  },
  cert_pin_state: null,
  webclient_token: { token_id: instance, ciphertext_b64: 'cipher', iv_b64: 'iv', issued_at: 1000 },
});

afterEach(() => vi.unstubAllGlobals());

it.each(['reminder', 'approval'] as const)(
  'opens a %s from its worker on the sending profile and rejects it after re-pairing',
  async kind => {
    vi.resetModules();
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const app = new URL('https://app.example.invalid/webclient/');
    const profiles = createInMemoryWebclientLocalStore();
    const address = 'wss://one.example.invalid/ws';
    const sender = await profiles.commitPair(address, pairing('first'));
    const target = await browserPushTarget((await profiles.listProfiles())[0]!);
    const other = await profiles.commitPair('wss://two.example.invalid/ws', pairing('second'));
    const reference = await browserApprovalReference('ask-private');
    const destinationHash = kind === 'approval' ? `#approvals/browser/${reference}` : '#data/reminder/rem_fixture';
    const message = kind === 'approval' ? { approval_ref: reference } : { reminder_id: 'rem_fixture' };
    const listeners = new Map<string, (event: object) => void>();
    const showNotification = vi.fn(async (_title: string, _options: NotificationOptions) => {});
    const openWindow = vi.fn(async (_url: string) => {});
    vi.stubGlobal('self', {
      registration: { scope: browserPushScope(app, target!, kind).href, showNotification },
      clients: { openWindow },
      addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
    });
    await import('../runtime/browser-reminder-worker.js');

    // No app window is involved until the worker opens one from the alert.
    let work: Promise<unknown> | undefined;
    const waitUntil = (value: Promise<unknown>) => { work = value; };
    listeners.get('push')!({ data: { json: () => message }, waitUntil });
    await work;
    expect(showNotification).toHaveBeenCalledWith(kind === 'approval' ? 'Recued approval' : 'Recued reminder', {
      body: kind === 'approval' ? 'A Recued approval is waiting.' : 'A reminder is due.',
      data: destinationHash, tag: destinationHash,
    });
    const close = vi.fn();
    listeners.get('notificationclick')!({ notification: { close, data: showNotification.mock.calls[0]?.[1].data }, waitUntil });
    await work;
    expect(close).toHaveBeenCalledOnce();
    const launched = new URL(openWindow.mock.calls[0]![0]);
    const replaceState = vi.fn();
    const view = { location: { href: launched.href, hash: launched.hash },
      history: { state: null, replaceState } } as unknown as Window;
    expect(await prepareBrowserPushClick(view, profiles)).toEqual({ ...target, launchHash: launched.hash, destinationHash });
    expect(await profiles.activeProfileId()).toBe(sender);
    expect(await prepareBrowserPushClick(view, profiles)).toBeUndefined();

    const stale = await stageBrowserPushClick(app, target!, kind, destinationHash);
    await profiles.commitPair(address, pairing('replacement'));
    await profiles.switchProfile(other);
    view.location.hash = stale.hash;
    expect(await prepareBrowserPushClick(view, profiles)).toBeUndefined();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', kind === 'approval' ? '#approvals' : '#data/reminder');
    expect(await profiles.activeProfileId()).toBe(other);
  },
);

const pushView = (navigator: () => object) => Object.defineProperty(
  { isSecureContext: true, PushManager: class {}, Notification: class {} }, 'navigator', { get: navigator },
) as unknown as Window & typeof globalThis;

it('says push is unavailable, without throwing, when a browser policy denies `navigator` (found 2026-12-12)', () => {
  const serviceWorker = {};
  const chrome = pushView(() => ({ serviceWorker, userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36' }));
  expect(browserPushSupported(chrome)).toBe(true);
  expect(serviceWorkerOf(chrome)).toBe(serviceWorker);
  const denied = pushView(() => { throw new Error('private browser policy detail'); });
  expect(browserPushSupported(denied)).toBe(false);
  expect(serviceWorkerOf(denied)).toBeUndefined();
});
