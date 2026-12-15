import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, type BrowserPushKind, type BrowserPushMessage, type BrowserReminderSubscription } from '@recued/contracts';
import { browserPushPublicKey, newBrowserPushKey, sendBrowserPush, validChromePushSubscription } from './browser-push-protocol.js';

const BATCH = 20;
export const BROWSER_PUSH_LIFETIME_MS = 24 * 60 * 60_000;

interface Subscription extends Omit<BrowserReminderSubscription, 'application_server_key'> {
  instance_id: string;
  generation: string;
}

interface Delivery {
  instance_id: string;
  generation: string;
  record_id: string;
  record_at: number;
  expires_at: number;
  attempts: number;
}

export interface BrowserPushOptions {
  db: Database.Database;
  deviceIsPaired: (instance: string) => boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface BrowserPushRun {
  maySend: (now: number) => boolean;
  now: () => number;
  signal: AbortSignal;
}

export function createBrowserPushQueue(opts: BrowserPushOptions, kind: BrowserPushKind) {
  const { db, deviceIsPaired } = opts;
  const prefix = kind === 'reminder' ? 'browser_reminder_push' : 'browser_approval_push';
  const id = kind === 'reminder' ? 'reminder_id' : 'ask_id';
  const at = kind === 'reminder' ? 'reminder_at' : 'ask_at';
  const subscribers = `${prefix}_subscriptions`;
  const deliveries = `${prefix}_deliveries`;
  const keys = `${prefix}_key`;
  // Preserve the existing reminder tables and keep the two opt-ins independent.
  // Only approvals need an enrollment cutoff to avoid notifying about old asks.
  const approval = kind === 'approval';
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${keys} (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1), private_key TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${subscribers} (
      instance_id TEXT PRIMARY KEY, generation TEXT NOT NULL,
      endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL
      ${approval ? ', enabled_at INTEGER NOT NULL' : ''}
    );
    CREATE TABLE IF NOT EXISTS ${deliveries} (
      instance_id TEXT NOT NULL, generation TEXT NOT NULL,
      ${id} TEXT NOT NULL, ${at} INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL, settled INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (instance_id, generation, ${id}, ${at})
    );
    CREATE INDEX IF NOT EXISTS ${prefix}_due ON ${deliveries}(next_attempt) WHERE settled = 0;
  `);
  const readKey = db.prepare<[], { private_key: string }>(`SELECT private_key FROM ${keys} WHERE singleton = 1`);
  const ensureKey = db.transaction(() => {
    const existing = readKey.get()?.private_key;
    if (existing) return existing;
    const key = newBrowserPushKey();
    db.prepare(`INSERT INTO ${keys} VALUES (1, ?)`).run(key);
    return key;
  }).immediate;
  const subscription = db.prepare<[string], Subscription>(`SELECT * FROM ${subscribers} WHERE instance_id = ?`);
  const forget = db.transaction((instance: string, generation: string) => {
    db.prepare(`DELETE FROM ${subscribers} WHERE instance_id = ? AND generation = ?`).run(instance, generation);
    db.prepare(`DELETE FROM ${deliveries} WHERE instance_id = ? AND generation = ?`).run(instance, generation);
  });
  const insert = db.prepare(`
    INSERT INTO ${subscribers} (instance_id,generation,endpoint,p256dh,auth${approval ? ',enabled_at' : ''})
    VALUES (?,?,?,?,?${approval ? ',?' : ''})
  `);
  const enqueue = db.prepare(`
    INSERT OR IGNORE INTO ${deliveries} (instance_id, generation, ${id}, ${at}, expires_at, next_attempt)
    SELECT instance_id, generation, @id, @at, @expires, @now FROM ${subscribers}
    ${approval ? 'WHERE enabled_at <= @at' : ''}
  `);
  const due = db.prepare<[number, number], Delivery>(`
    SELECT *, ${id} AS record_id, ${at} AS record_at FROM ${deliveries} WHERE settled = 0 AND next_attempt <= ?
    ORDER BY next_attempt, ${id}, instance_id LIMIT ?
  `);
  const settle = db.prepare(`UPDATE ${deliveries} SET settled = 1 WHERE instance_id = ? AND generation = ? AND ${id} = ? AND ${at} = ?`);
  const stillQueued = db.prepare(`SELECT 1 FROM ${deliveries} WHERE settled = 0 AND instance_id = ? AND generation = ? AND ${id} = ? AND ${at} = ?`);
  const retry = db.prepare(`UPDATE ${deliveries} SET attempts = attempts + 1, next_attempt = ? WHERE instance_id = ? AND generation = ? AND ${id} = ? AND ${at} = ?`);
  let running: Promise<void> | undefined;

  return {
    status(instance: string) {
      return { enabled: deviceIsPaired(instance) && subscription.get(instance) !== undefined };
    },
    key(instance: string) {
      if (!deviceIsPaired(instance)) throw new RpcError('unauthorized', 'A paired browser is required.', 401);
      return { application_server_key: browserPushPublicKey(ensureKey()) };
    },
    enable(instance: string, input: BrowserReminderSubscription) {
      if (!deviceIsPaired(instance)) throw new RpcError('unauthorized', 'A paired browser is required.', 401);
      if (!validChromePushSubscription(input)) throw new RpcError('bad_request', 'This browser did not provide a supported Chrome push subscription.', 400);
      const key = readKey.get()?.private_key;
      if (!key || browserPushPublicKey(key) !== input.application_server_key) {
        throw new RpcError('resource_changed', 'The browser notification key changed. Enable notifications again.', 409);
      }
      db.transaction(() => {
        const prior = subscription.get(instance);
        if (prior?.endpoint === input.endpoint && prior.p256dh === input.p256dh && prior.auth === input.auth) return;
        const existing = db.prepare<[string], { instance_id: string }>(
          `SELECT instance_id FROM ${subscribers} WHERE endpoint = ?`,
        ).get(input.endpoint);
        if (existing && existing.instance_id !== instance) {
          throw new RpcError('bad_request', 'This push subscription belongs to another paired browser.', 400);
        }
        if (prior) forget(instance, prior.generation);
        insert.run(instance, randomUUID(), input.endpoint, input.p256dh, input.auth,
          ...(approval ? [(opts.now ?? Date.now)()] : []));
      }).immediate();
      return { enabled: true };
    },
    disable(instance: string) {
      const prior = subscription.get(instance);
      if (prior) forget(instance, prior.generation);
      return { enabled: false };
    },
    hasSubscriptions() {
      return db.prepare(`SELECT 1 FROM ${subscribers} LIMIT 1`).get() !== undefined;
    },
    enqueue(recordId: string, recordAt: number, expiresAt: number, now: number) {
      enqueue.run({ id: recordId, at: recordAt, expires: expiresAt, now });
    },
    retireQueued(matches: (recordId: string) => boolean) {
      const retire = db.prepare(`UPDATE ${deliveries} SET settled = 1 WHERE settled = 0 AND ${id} = ?`);
      const queued = db.prepare<[], { record_id: string }>(`SELECT DISTINCT ${id} AS record_id FROM ${deliveries} WHERE settled = 0`);
      for (const { record_id } of queued.all()) if (matches(record_id)) retire.run(record_id);
    },
    pruneExpired(now: number) {
      db.prepare(`DELETE FROM ${deliveries} WHERE expires_at <= ?`).run(now);
    },
    flush(input: BrowserPushRun & {
      read(job: Delivery): BrowserPushMessage | 'retry' | null | Promise<BrowserPushMessage | 'retry' | null>;
    }): Promise<void> {
      if (running) return running;
      const run = async () => {
        if (input.signal.aborted) return;
        for (const row of db.prepare<[], Pick<Subscription, 'instance_id' | 'generation'>>(
          `SELECT instance_id, generation FROM ${subscribers}`,
        ).all()) {
          if (!deviceIsPaired(row.instance_id)) forget(row.instance_id, row.generation);
        }
        const privateKey = readKey.get()?.private_key;
        if (!privateKey) return;
        for (const job of due.all(input.now(), BATCH)) {
          let now = input.now();
          if (input.signal.aborted || !input.maySend(now)) break;
          const key = [job.instance_id, job.generation, job.record_id, job.record_at] as const;
          if (job.expires_at <= now) { settle.run(...key); continue; }
          const message = await input.read(job);
          now = input.now();
          if (input.signal.aborted || !input.maySend(now)) break;
          if (!stillQueued.get(...key)) continue;
          if (!message || job.expires_at <= now) { settle.run(...key); continue; }
          const sub = subscription.get(job.instance_id);
          if (!sub || sub.generation !== job.generation || !deviceIsPaired(job.instance_id)) {
            forget(job.instance_id, job.generation);
            continue;
          }
          if (message === 'retry') { retry.run(now + 60_000, ...key); continue; }
          let status = 0;
          try {
            status = await sendBrowserPush({
              subscription: sub, privateKey, message,
              ttl: Math.max(1, Math.floor((job.expires_at - now) / 1000)), now,
              signal: input.signal, fetchImpl: opts.fetchImpl,
            });
          } catch { /* A network failure stays pending. */ }
          if (input.signal.aborted) break;
          if (status === 404 || status === 410) forget(job.instance_id, job.generation);
          else if (status >= 200 && status < 300 || status >= 400 && status < 500 && status !== 429) settle.run(...key);
          else retry.run(now + Math.min(60 * 60_000, 60_000 * 2 ** Math.min(job.attempts, 6)), ...key);
        }
      };
      running = run().finally(() => { running = undefined; });
      return running;
    },
  };
}
