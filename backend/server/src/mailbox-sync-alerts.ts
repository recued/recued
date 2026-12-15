import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, mailAccountCapabilities, type MailboxSyncWatch, type MailboxSyncWatchSetRequest } from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import type { CollectionInstanceRecord, CollectionInstanceStore } from './collections/instance-store.js';
import { AUTHENTICATION_ALERT_GRACE_MS, type AuthenticationAlertNotice } from './authentication-alert-store.js';
import { authenticationRepairHash } from './authentication-alert-runtime.js';
import { authenticationRepairTargetHasIssue } from './authentication-repair-worklist.js';
import { PUSH_GRACE_MS, settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';

interface WatchRow {
  slug: string;
  incarnation: string;
  enabled: number;
  waiting_for_sync: number;
  last_good_at: number | null;
  outage_id: string | null;
  failure_since: number | null;
  claimed: number;
}

interface MailboxSyncNotice {
  slug: string;
  id: string;
  at: number;
  reason: 'auth' | 'sync';
}

const recovered = (row: WatchRow, account: CollectionInstanceRecord): boolean =>
  account.last_synced_at !== null && (row.last_good_at === null || account.last_synced_at > row.last_good_at);
const reason = (account: CollectionInstanceRecord): MailboxSyncNotice['reason'] =>
  account.auth_state === 'degraded' ? 'sync' : 'auth';
const view = (incarnation: string, row: WatchRow | undefined, account: CollectionInstanceRecord): MailboxSyncWatch => ({
  incarnation, enabled: row?.enabled === 1,
  ...(row?.enabled && row.waiting_for_sync && !recovered(row, account) ? { waiting_for_sync: true } : {}),
});

export const createMailboxSyncWatchStore = (db: Database.Database, instances: CollectionInstanceStore, now = Date.now) => {
  db.exec(`CREATE TABLE IF NOT EXISTS mailbox_sync_watch (
    slug TEXT PRIMARY KEY NOT NULL, incarnation TEXT NOT NULL, enabled INTEGER NOT NULL,
    waiting_for_sync INTEGER NOT NULL, last_good_at INTEGER,
    outage_id TEXT UNIQUE, failure_since INTEGER, claimed INTEGER NOT NULL
  )`);
  const get = db.prepare('SELECT * FROM mailbox_sync_watch WHERE slug=?');
  const all = db.prepare('SELECT * FROM mailbox_sync_watch');
  const findOutage = db.prepare('SELECT * FROM mailbox_sync_watch WHERE outage_id=?');
  const remove = db.prepare('DELETE FROM mailbox_sync_watch WHERE slug=? AND incarnation=?');
  const write = db.prepare(`INSERT INTO mailbox_sync_watch
    (slug,incarnation,enabled,waiting_for_sync,last_good_at,outage_id,failure_since,claimed)
    VALUES (@slug,@incarnation,@enabled,@waiting_for_sync,@last_good_at,@outage_id,@failure_since,@claimed)
    ON CONFLICT(slug) DO UPDATE SET incarnation=excluded.incarnation,enabled=excluded.enabled,
      waiting_for_sync=excluded.waiting_for_sync,last_good_at=excluded.last_good_at,outage_id=excluded.outage_id,
      failure_since=excluded.failure_since,claimed=excluded.claimed`);
  const claim = db.prepare('UPDATE mailbox_sync_watch SET claimed=1 WHERE outage_id=? AND claimed=0');

  const accountFor = (slug: string) => {
    const account = instances.get('mail', slug);
    if (!account || !mailAccountCapabilities(account.adapter_type).receive_capable) return undefined;
    const incarnation = instances.getIncarnation?.('mail', slug);
    if (!incarnation) return undefined;
    const saved = get.get(slug) as WatchRow | undefined;
    return { account, incarnation, watch: saved?.incarnation === incarnation ? saved : undefined };
  };
  const seed = (account: CollectionInstanceRecord, incarnation: string): WatchRow => ({
    slug: account.slug, incarnation, enabled: 1, waiting_for_sync: account.auth_state === 'healthy' ? 0 : 1,
    last_good_at: account.last_synced_at, outage_id: null, failure_since: null, claimed: 0,
  });
  const rearm = (row: WatchRow, account: CollectionInstanceRecord): WatchRow => ({
    ...row, waiting_for_sync: 0, last_good_at: account.last_synced_at, outage_id: null, failure_since: null, claimed: 0,
  });
  const pending = (row: WatchRow, account: CollectionInstanceRecord, at: number): MailboxSyncNotice | undefined => {
    if (!row.enabled || !row.outage_id || row.failure_since === null || row.claimed
      || account.auth_state === 'healthy' || recovered(row, account)) return undefined;
    const failure = reason(account);
    if (failure === 'sync' && at - row.failure_since < AUTHENTICATION_ALERT_GRACE_MS) return undefined;
    return { id: row.outage_id, at, slug: row.slug, reason: failure };
  };

  return {
    read(slug: string): MailboxSyncWatch | undefined {
      const row = accountFor(slug);
      return row ? view(row.incarnation, row.watch, row.account) : undefined;
    },
    set: db.transaction((input: MailboxSyncWatchSetRequest): MailboxSyncWatch => {
      if (typeof input?.slug !== 'string' || typeof input.incarnation !== 'string' || typeof input.enabled !== 'boolean')
        throw new RpcError('bad_request', 'Choose a mailbox and whether to watch its sync.', 400);
      const found = accountFor(input.slug);
      if (!found || found.incarnation !== input.incarnation)
        throw new RpcError('resource_changed', 'This mailbox changed. Refresh its account before changing sync alerts.', 409);
      const { account, incarnation, watch } = found;
      if (watch?.enabled === Number(input.enabled)) return view(incarnation, watch, account);
      const next = watch && recovered(watch, account) ? rearm(watch, account) : watch;
      if (input.enabled) {
        const saved = next?.outage_id ? { ...next, enabled: 1 } : seed(account, incarnation);
        write.run(saved);
        return view(incarnation, saved, account);
      }
      if (next?.outage_id) {
        // Keep ownership of this outage until recovery, including a notice
        // already in history. Stopping its watch must not send it again.
        const saved = { ...next, enabled: 0 };
        write.run(saved);
        return view(incarnation, saved, account);
      }
      remove.run(input.slug, incarnation);
      return view(incarnation, undefined, account);
    }).immediate,
    /** Only the broad authentication notification worker uses this. Repair
     * and access history still read the real per-account status. */
    coversFailure(slug: string): boolean {
      const found = accountFor(slug);
      if (!found?.watch || found.account.auth_state === 'healthy') return false;
      const { account, watch } = found;
      return recovered(watch, account) ? watch.enabled === 1
        : !watch.waiting_for_sync && (watch.enabled === 1 || watch.outage_id !== null);
    },
    evaluate: db.transaction((): MailboxSyncNotice[] => {
      const notices: MailboxSyncNotice[] = [];
      const at = now();
      for (const original of all.all() as WatchRow[]) {
        const found = accountFor(original.slug);
        if (!found?.watch) { remove.run(original.slug, original.incarnation); continue; }
        const { account } = found;
        let row = recovered(original, account) ? rearm(original, account) : original;
        if (!row.enabled && !row.outage_id) { remove.run(row.slug, row.incarnation); continue; }
        if (row.enabled && !row.waiting_for_sync && !row.outage_id && account.auth_state !== 'healthy') {
          const since = row.failure_since ?? at;
          if (reason(account) === 'auth' || at - since >= AUTHENTICATION_ALERT_GRACE_MS) {
            row = { ...row, outage_id: `mailbox-sync:${randomUUID()}`, failure_since: since };
          } else if (row.failure_since === null) {
            row = { ...row, failure_since: since };
          }
        }
        if (row !== original) write.run(row);
        const notice = pending(row, account, at);
        if (notice) notices.push(notice);
      }
      return notices;
    }).immediate,
    claim: db.transaction((id: string): boolean => {
      const row = findOutage.get(id) as WatchRow | undefined;
      const found = row && accountFor(row.slug);
      return !!(row && found?.watch && pending(row, found.account, now()) && claim.run(id).changes === 1);
    }).immediate,
  };
};

export type MailboxSyncWatchStore = ReturnType<typeof createMailboxSyncWatchStore>;

/** Redirect only a notice whose causes are all covered by mailbox watches.
 * Independent credential and configuration problems keep their own alerts. */
export const watchCoversAuthenticationNotice = (store: MailboxSyncWatchStore, notice: AuthenticationAlertNotice): boolean => {
  if (notice.kind !== 'problem' || (notice.level !== 'review' && notice.level !== 'rejected')) return false;
  const { group } = notice;
  const issues = notice.level === 'rejected' ? group.issues.filter(issue => issue.code === 'credential_rejected') : group.issues;
  const watched = group.targets.filter(target =>
    target.kind === 'collection' && target.platform === 'mail' && store.coversFailure(target.slug));
  return issues.length > 0 && issues.every(issue =>
    (issue.code === 'credential_rejected' || issue.code === 'access_unconfirmed')
    && watched.some(target => authenticationRepairTargetHasIssue(group, target, [issue])));
};

export const createMailboxSyncAlertRuntime = (deps: {
  store: MailboxSyncWatchStore;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  canRun: () => boolean;
  getPublicBaseUrl: () => string | null;
  intervalMs?: number;
}) => {
  let timer: ReturnType<typeof setInterval> | undefined;
  let running: Promise<void> | undefined;
  let pushing = false;
  let stopped = false;
  const allowed = () => !stopped && deps.canRun();
  const tick = (): Promise<void> => {
    if (!allowed()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      for (const notice of deps.store.evaluate().slice(0, 10)) {
        if (!allowed()) return;
        const hash = authenticationRepairHash({ kind: 'collection', platform: 'mail', slug: notice.slug });
        const base = deps.getPublicBaseUrl();
        const message: NotificationMessage = {
          title: notice.reason === 'auth' ? 'Mailbox sign-in needs attention' : 'Mailbox sync needs attention',
          text: notice.reason === 'auth' ? `${notice.slug} could not sign in. Open the mailbox to review its authentication.`
            : `${notice.slug} has had persistent sync failures. Open the mailbox to review its status and re-sync.`,
          ...(base ? { link_url: `${base.replace(/\/+$/, '')}/${hash}` } : {}),
        };
        // The stable activity ID is replayable if the server restarts before
        // claiming the live notice. A claimed push is attempted once.
        await deps.auditLog.logActivity({ activity_id: notice.id, timestamp: notice.at, action: 'notification_fired',
          target: notice.slug, detail: JSON.stringify({ ...message, link_url: message.link_url ?? hash }) });
        if (!allowed() || !deps.store.claim(notice.id)) continue;
        pushing = true;
        try { await deps.notifier.notify(message, undefined, { persisted_activity_id: notice.id, ui_link_url: hash }); }
        catch { /* Owner notification history already contains this notice. */ }
        finally { pushing = false; }
      }
    })().catch(error => { console.warn('[mailbox-sync-alerts] could not record the notification. Retrying on the next check.', error); })
      .finally(() => { running = undefined; });
    return running;
  };
  return {
    tick,
    start() {
      if (timer || stopped) return;
      timer = setInterval(() => { void tick(); }, deps.intervalMs ?? 60_000);
      timer.unref(); void tick();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      if (running) await settleWithin(running, pushing ? PUSH_GRACE_MS : STOP_GRACE_MS);
    },
  };
};
