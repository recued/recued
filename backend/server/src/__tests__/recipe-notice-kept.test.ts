/** A recipe's in-app notice waits for an owner who is not looking.
 *
 *  Found with a repair shop's morning summary (D-420, 2026-12-24): the recipe ran at 7:30, in-app was the
 *  only channel set up, and the app was closed. The notice went to the apps open at that moment, as a toast of six
 *  seconds, and nothing kept it: at 8:00 the owner opened the app and saw nothing. Recued's own notices were kept, and
 *  shown once when the owner is back.
 *
 *  Real throughout except the browser's clock and storage: the stores and dispatchers `recued serve` composes, the
 *  handler a recipe's step reaches, the bus, the history the app reads, and the app's own catch-up. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntimeConfigStore } from '@recued/config';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry, type AuditLogStore } from '@recued/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NOTICE_CATCH_UP_CONNECT_DELAY_MS, NOTICE_CATCH_UP_SETTLE_MS, followNoticeCatchUp, type NoticeCatchUpToast,
} from '../../../../apps/webclient/src/notice-catch-up.js';
import { createBootTrace } from '../cli/boot-trace.js';
import type { CollectionRegistry } from '../collections/registry.js';
import { composeConnectionNotification } from '../composition/bin/wire-connection-notification.js';
import { createEventBus, type EventBus } from '../events/bus.js';
import { handleNotificationRecent } from '../history-handler.js';
import { handleNotificationSend, type NotificationDeps, type NotificationSendArgs } from '../notification-handler.js';
import { composeAppContext } from '../serve/compose-app-context.js';
import { composeCollectionContext } from '../serve/compose-collection-context.js';
import { createExecutionLateBoundRefs } from '../serve/compose-execution-context.js';
import { composeStorageContext } from '../serve/compose-storage-context.js';
import type { ConnectionStoreSqlite } from '../storage/connection-store.js';
import { unlockServerVault } from './helpers/unlocked-vault.js';

/** What the kernel hands over for a recipe's `core.notification.send` step: the engine adds who sent it. */
const MORNING: NotificationSendArgs = {
  title: 'Today at the shop', text: '2 cars come in. 1 is ready to collect.', ui_link_url: '#recipe/shop-morning', source_recipe_id: 'shop-morning',
};
const FROM = '— sent by recipe shop-morning';

const history = (): AuditLogStore => createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
const connections = (rows: readonly unknown[]): ConnectionStoreSqlite => ({ list: () => rows }) as unknown as ConnectionStoreSqlite;
const inAppConnection = { pk: 'notification:mine', kind: 'notification', name: 'mine', subtype: 'in-app', display_name: 'Mine', config_json: '{}',
  auth_ciphertext: '', enrolled_at: 1, updated_at: 1 };

const server = (options: { auditLog?: Pick<AuditLogStore, 'logActivity'>; rows?: readonly unknown[] } = {}) => {
  const bus = createEventBus();
  const { channelDispatchers } = composeConnectionNotification({ connectionStore: connections(options.rows ?? []), keys: undefined, eventBus: bus,
    collectionRegistry: {} as CollectionRegistry, ...(options.auditLog ? { auditLog: options.auditLog } : {}) });
  return { send: (args: NotificationSendArgs) => handleNotificationSend({ dispatchers: channelDispatchers! } as NotificationDeps, args), live: () => frames(bus) };
};
const frames = (bus: EventBus) => bus.replay(0).filter((event) => event.kind === 'notification.notify');
const kept = async (auditLog: AuditLogStore) => (await handleNotificationRecent({ auditLog }, {})).notifications;

describe('a recipe\'s in-app notice is kept', () => {
  it('⛔ with its words, its link and its time, and the live one carries the same id', async () => {
    const auditLog = history(), s = server({ auditLog }), before = Date.now();
    expect(await s.send(MORNING)).toEqual({ delivered_to: ['in_app'], failed: [] });
    const rows = await kept(auditLog);
    expect(rows).toEqual([{ id: expect.stringMatching(/^recipe-notice:/), title: MORNING.title, text: `${MORNING.text}\n\n${FROM}`,
      link_url: MORNING.ui_link_url, ui_link_url: MORNING.ui_link_url, fired_at: expect.any(Number) }]);
    expect(rows[0]!.fired_at).toBeGreaterThanOrEqual(before);
    expect(s.live()).toEqual([expect.objectContaining({ activity_id: rows[0]!.id, title: MORNING.title, text: rows[0]!.text })]);
    // The run's recipe, for whoever reads the activity.
    expect((await auditLog.listActivities())[0]).toMatchObject({ action: 'notification_fired', target: 'shop-morning' });
  });

  it('two alike are two notices', async () => {
    const auditLog = history(), s = server({ auditLog });
    await s.send(MORNING); await s.send(MORNING);
    expect(new Set((await kept(auditLog)).map((row) => row.id)).size).toBe(2);
  });

  it('through an in-app connection of the owner\'s own too, with the words the app matches it by', async () => {
    const auditLog = history(), s = server({ auditLog, rows: [inAppConnection] });
    expect((await s.send(MORNING)).delivered_to).toEqual(['in_app']);
    const rows = await kept(auditLog), live = s.live() as Array<{ title?: string; text: string }>;
    expect(rows).toHaveLength(1);
    expect(live.map((event) => [event.title, event.text])).toEqual([[rows[0]!.title, rows[0]!.text]]);
  });

  it('⛔ one that cannot be kept still goes out', async () => {
    const logActivity = vi.fn(async () => { throw new Error('disk full'); }), s = server({ auditLog: { logActivity } });
    expect((await s.send(MORNING)).delivered_to).toEqual(['in_app']);
    expect(logActivity).toHaveBeenCalledTimes(1);
    expect(s.live()).toHaveLength(1);
    expect(s.live()[0]).not.toHaveProperty('activity_id');
  });

  it('nothing is kept of what has its own place (a reminder, the Agenda), or of a notice sent elsewhere only', async () => {
    const auditLog = history(), s = server({ auditLog });
    await s.send({ title: 'Agenda · Sat 7 Nov', text: '09:00  Run 5 km', ui_link_url: '#today' });
    await s.send({ text: 'Water the plants', source_recipe_id: ' ' });
    await s.send({ ...MORNING, channels: ['slack'] });
    expect(await kept(auditLog)).toEqual([]);
    expect(s.live()).toHaveLength(2);
  });
});

describe('the owner\'s app shows it once', () => {
  /** One browser: its storage outlives a page, its clock runs from now, and it reads this server. */
  const browser = (auditLog: AuditLogStore, bus: EventBus) => {
    const saved = new Map<string, string>();
    return (visible = true) => {
      const shown: NoticeCatchUpToast[] = [], timers: Array<{ at: number; run: () => void }> = []; let clock = 0;
      const page = followNoticeCatchUp({
        subscribe: ((kind: string, listener: (event: never) => void) => {
          const id = `page-${Math.random()}`;
          bus.subscribe(id, { kinds: [kind] as never }, (event) => { listener(event as never); });
          return () => { bus.unsubscribe(id); };
        }) as never,
        listRecent: (args) => handleNotificationRecent({ auditLog }, args), present: (toast) => { shown.push(toast); }, isVisible: () => visible,
        storage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => { saved.set(key, value); } },
        setTimer: (run, ms) => { const timer = { at: clock + ms, run }; timers.push(timer); return { cancel: () => { timers.splice(timers.indexOf(timer) >>> 0, 1); } }; },
        formatWhen: () => 'at 07:30',
      });
      const pass = async (ms: number) => {
        for (const until = clock + ms; ;) {
          for (let n = 0; n < 30; n += 1) await Promise.resolve();
          const next = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
          if (next === undefined) { clock = until; return; }
          timers.splice(timers.indexOf(next), 1); clock = next.at; next.run();
        }
      };
      page.setConnected(true);
      return { shown, close: () => { page.dispose(); }, settle: () => pass(NOTICE_CATCH_UP_CONNECT_DELAY_MS + NOTICE_CATCH_UP_SETTLE_MS + 5_000) };
    };
  };
  const both = () => {
    const auditLog = history(), bus = createEventBus();
    const { channelDispatchers } = composeConnectionNotification({ connectionStore: connections([]), keys: undefined, eventBus: bus,
      collectionRegistry: {} as CollectionRegistry, auditLog });
    return { open: browser(auditLog, bus), send: () => handleNotificationSend({ dispatchers: channelDispatchers! } as NotificationDeps, MORNING) };
  };

  it('⛔ sent while the app was closed: shown when it opens, with its time, and not again', async () => {
    const { open, send } = both();
    const yesterday = open(); await yesterday.settle(); yesterday.close();
    await send();
    const today = open(); await today.settle();
    expect(today.shown).toEqual([expect.objectContaining({ title: MORNING.title, sticky: true, link_url: MORNING.ui_link_url,
      text: `${MORNING.text}\n\n${FROM}. Sent at 07:30.` })]);
    today.close();
    const later = open(); await later.settle();
    expect(later.shown).toEqual([]);
  });

  it('sent while the owner was looking: its toast was enough, and it does not come back', async () => {
    const { open, send } = both();
    const page = open(); await page.settle();
    await send(); await page.settle();
    expect(page.shown).toEqual([]);
    page.close();
    const later = open(); await later.settle();
    expect(later.shown).toEqual([]);
  });
});

describe('the server keeps it as it is put together', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it('⛔ its own in-app channel writes to the history the app reads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-recipe-notice-')); dirs.push(dir);
    const dbPath = join(dir, 'server.db'), runtimeConfig = createRuntimeConfigStore({});
    const storage = await composeStorageContext({ dbPath, runtimeConfig,
      bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
      vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 } });
    try {
      const app = composeAppContext({ db: storage.db, dbPath, envLlmConfig: storage.envLlmConfig, gateRegistry: storage.gateRegistry,
        auditLog: storage.auditLog, eventBus: storage.eventBus, serverInstanceId: storage.serverInstanceId, recipeStore: storage.recipeStore,
        pairedInstances: storage.pairedInstances, workEntityStore: storage.workEntityStoreRef, chatLateBound: createExecutionLateBoundRefs() });
      await unlockServerVault(app.keys!);
      const collection = composeCollectionContext({ db: storage.db, dbPath, runtimeConfig, manifests: storage.manifests,
        baseVault: storage.baseVault, auditLog: storage.auditLog, cacheBlobs: app.cacheBlobs, warehouseBus: app.warehouseBus,
        contactStore: app.contactStoreRef, mailFactStore: storage.mailFactStoreRef, gateRegistry: storage.gateRegistry,
        accountStore: storage.accountStore, eventBus: storage.eventBus, keys: app.keys, connectionStore: app.connectionStoreRef,
        workEntityStore: storage.workEntityStoreRef, enrichmentCascade: app.enrichmentCascadeRef });

      expect(await handleNotificationSend({ dispatchers: collection.channelDispatchers! } as NotificationDeps, MORNING))
        .toEqual({ delivered_to: ['in_app'], failed: [] });

      expect(await kept(storage.auditLog!)).toEqual([expect.objectContaining({ title: MORNING.title, ui_link_url: MORNING.ui_link_url })]);
    } finally { storage.db.close(); }
  });
});
