import type { BrowserPushKind, BrowserReminderSubscription, WebclientServerProfile } from '@recued/contracts';
import type { WebclientProfileStore } from '../storage/local-store.js';
import {
  browserPushFallbackHash, browserPushScope, browserPushTarget, clearBrowserReminderClicks, isBrowserPushLaunch,
  readBrowserPushScope, takeBrowserPushClick, type BrowserPushTarget,
} from './browser-reminder-routing.js';

const WORKER = 'browser-reminder-worker.js';
const workerFor = (app: URL) => new URL(WORKER, app).href;

// A browser policy can deny `navigator` itself, so reading it throws. Push is then unavailable, and the check
// must say so rather than stop the app from starting (the browser tests found both starts failing, 2026-12-12).
export const serviceWorkerOf = (view: Window & typeof globalThis): ServiceWorkerContainer | undefined => {
  try {
    return 'serviceWorker' in view.navigator ? view.navigator.serviceWorker : undefined;
  } catch { return undefined; }
};

export const browserPushSupported = (view: Window & typeof globalThis): boolean => {
  try {
    return view.isSecureContext && 'PushManager' in view && 'Notification' in view && 'serviceWorker' in view.navigator
      && /\bChrome\/\d+/u.test(view.navigator.userAgent);
  } catch { return false; }
};

const sameTarget = (first: BrowserPushTarget, second?: BrowserPushTarget): boolean =>
  first.profileId === second?.profileId && first.stamp === second.stamp;

async function retire(registration: ServiceWorkerRegistration): Promise<void> {
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) await subscription.unsubscribe();
  for (const notification of await registration.getNotifications()) notification.close();
  await registration.unregister();
}

const registrations = async (app: URL, sw: ServiceWorkerContainer) =>
  (await sw.getRegistrations()).flatMap(registration => {
    const scope = readBrowserPushScope(new URL(registration.scope));
    const worker = registration.active ?? registration.waiting ?? registration.installing;
    return scope?.app.href === app.href && worker?.scriptURL === workerFor(app)
      ? [{ registration, target: scope.target }] : [];
  });

export async function clearBrowserPushDevice(app: URL, sw: ServiceWorkerContainer): Promise<void> {
  await Promise.all((await registrations(app, sw)).map(({ registration }) => retire(registration)));
  await clearBrowserReminderClicks(app);
}

/** Forget local subscriptions when a profile is removed or paired again. */
export async function retireOldBrowserPushRegistrations(app: URL, sw: ServiceWorkerContainer, profiles: WebclientProfileStore): Promise<void> {
  const entries = await registrations(app, sw);
  if (entries.length === 0) return;
  const roster = await profiles.listProfiles();
  for (const { registration, target } of entries) {
    const profile = roster.find(row => row.id === target.profileId);
    if (!sameTarget(target, profile ? await browserPushTarget(profile) : undefined)) await retire(registration);
  }
}

export async function prepareBrowserPushClick(view: Window, profiles: WebclientProfileStore) {
  const hash = view.location.hash;
  if (!isBrowserPushLaunch(hash)) return;
  try {
    const click = await takeBrowserPushClick(new URL('./', view.location.href), hash);
    const profile = click && (await profiles.listProfiles()).find(row => row.id === click.profileId);
    if (click && profile && sameTarget(click, await browserPushTarget(profile))) {
      const active = await profiles.activeProfileId();
      if (view.location.hash !== hash) return;
      if (active !== profile.id) await profiles.switchProfile(profile.id);
      if (await profiles.activeProfileId() === profile.id) return click;
    }
  } catch { /* Open the matching list if this browser could not recover the click. */ }
  if (view.location.hash === hash) view.history.replaceState(view.history.state, '', browserPushFallbackHash(hash));
}

async function waitForActivation(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active) return;
  const worker = registration.installing ?? registration.waiting;
  if (!worker) throw new Error('The notification service could not start in this browser.');
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', changed);
      if (error) reject(error); else resolve();
    };
    const changed = () => {
      if (worker.state === 'activated') finish();
      if (worker.state === 'redundant') finish(new Error('The notification service could not start in this browser.'));
    };
    const timer = setTimeout(() => finish(new Error('The notification service did not start. Try again.')), 8_000);
    worker.addEventListener('statechange', changed);
    changed();
  });
}

const keyBytes = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));

export interface BrowserPushDeviceStatus {
  enabled: boolean;
  registered: boolean;
}

export interface BrowserPushDevice {
  status(): Promise<BrowserPushDeviceStatus>;
  enable(): Promise<void>;
  disable(): Promise<void>;
}

export function createBrowserPushDevice(opts: {
  kind: BrowserPushKind;
  view: Window & typeof globalThis;
  profile: () => Promise<WebclientServerProfile | undefined>;
  status: () => Promise<{ enabled: boolean }>;
  key: () => Promise<{ application_server_key: string }>;
  enable: (subscription: BrowserReminderSubscription) => Promise<{ enabled: boolean }>;
  disable: () => Promise<{ enabled: boolean }>;
}): BrowserPushDevice {
  const { view } = opts;
  const sw = view.navigator.serviceWorker;
  const app = new URL('./', view.location.href);
  const current = async () => {
    const profile = await opts.profile();
    const target = profile && await browserPushTarget(profile);
    if (!target) throw new Error('Pair this browser again to receive notifications.');
    return target;
  };
  const assertTarget = async (target: BrowserPushTarget) => {
    if (!sameTarget(target, await current())) throw new Error('The pairing changed. Reopen Notifications to try again.');
  };
  const find = async (scope: URL) => {
    const reg = await sw.getRegistration(scope.href);
    return reg?.scope === scope.href ? reg : undefined;
  };
  const locked = async (scope: URL, action: () => Promise<void>): Promise<void> => {
    if (view.navigator.locks) await view.navigator.locks.request(scope.href, action);
    else await action();
  };

  return {
    async status() {
      const target = await current();
      const reg = await find(browserPushScope(app, target, opts.kind));
      const locallySubscribed = Boolean(reg && await reg.pushManager.getSubscription());
      const remote = await opts.status();
      return {
        enabled: view.Notification.permission === 'granted' && locallySubscribed && remote.enabled,
        registered: locallySubscribed || remote.enabled,
      };
    },
    async enable() {
      // Permission is requested directly from the explicit button gesture.
      if (await view.Notification.requestPermission() !== 'granted') {
        throw new Error('Allow notifications in this browser to receive alerts.');
      }
      const target = await current();
      const scope = browserPushScope(app, target, opts.kind);
      await locked(scope, async () => {
        await assertTarget(target);
        const key = await opts.key();
        const applicationServerKey = keyBytes(key.application_server_key);
        const registration = await sw.register(workerFor(app), { scope: scope.href });
        await waitForActivation(registration);
        let sub = await registration.pushManager.getSubscription();
        const existingKey = sub?.options.applicationServerKey;
        if (sub && (!existingKey || new Uint8Array(existingKey).join(',') !== applicationServerKey.join(','))) {
          await sub.unsubscribe();
          sub = null;
        }
        sub ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
        const registrationKeys = sub.toJSON().keys;
        if (!registrationKeys?.p256dh || !registrationKeys.auth) throw new Error('The browser did not finish registering for notifications.');
        await assertTarget(target);
        const result = await opts.enable({
          endpoint: sub.endpoint, p256dh: registrationKeys.p256dh, auth: registrationKeys.auth,
          application_server_key: key.application_server_key,
        });
        if (!result.enabled) throw new Error('The server did not confirm browser notifications.');
      });
    },
    async disable() {
      const target = await current();
      const scope = browserPushScope(app, target, opts.kind);
      await locked(scope, async () => {
        const reg = await find(scope);
        if (reg) await retire(reg);
        // Unsubscribing takes effect on this device even if the server is down.
        await assertTarget(target);
        await opts.disable().catch(() => {});
      });
    },
  };
}
