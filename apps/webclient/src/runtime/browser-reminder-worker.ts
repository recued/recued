import { reminderDetailLink, type BrowserPushMessage } from '@recued/contracts';
import { browserPushDestinationMatches, readBrowserPushScope, stageBrowserPushClick } from './browser-reminder-routing.js';

interface PushEvent {
  data?: { json(): BrowserPushMessage };
  waitUntil(work: Promise<unknown>): void;
}

interface NotificationClick {
  notification: Notification;
  waitUntil(work: Promise<unknown>): void;
}

declare const self: {
  registration: ServiceWorkerRegistration;
  clients: { openWindow(url: string): Promise<unknown> };
  addEventListener(type: 'push', listener: (event: PushEvent) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: NotificationClick) => void): void;
};

const binding = readBrowserPushScope(new URL(self.registration.scope));
if (binding) {
  const { app, target, kind } = binding;
  self.addEventListener('push', event => {
    let route: string;
    try {
      const message = event.data?.json();
      if (!message || typeof message !== 'object') return;
      if (kind === 'approval' && 'approval_ref' in message && typeof message.approval_ref === 'string') route = `#approvals/browser/${message.approval_ref}`;
      else if (kind === 'reminder' && 'reminder_id' in message && typeof message.reminder_id === 'string') route = reminderDetailLink(message.reminder_id);
      else return;
    }
    catch { return; }
    if (!browserPushDestinationMatches(kind, route)) return;
    event.waitUntil(self.registration.showNotification(kind === 'approval' ? 'Recued approval' : 'Recued reminder', {
      body: kind === 'approval' ? 'A Recued approval is waiting.' : 'A reminder is due.',
      tag: route,
      data: route,
    }));
  });
  self.addEventListener('notificationclick', event => {
    event.notification.close();
    const route: unknown = event.notification.data;
    if (typeof route !== 'string' || !browserPushDestinationMatches(kind, route)) return;
    event.waitUntil((async () => {
      const url = await stageBrowserPushClick(app, target, kind, route);
      await self.clients.openWindow(url.href);
    })());
  });
}
