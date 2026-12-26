/** D-413 slice 3 — where a mailbox's mail starts, as its page shows it, and moving that start further back: the same
 *  year setting as at setup, later (ruling 4). Only the new part is read, from the new start to the old one, as a first
 *  read is (§3.3): newest first, paced, with its progress and Pause. A copy it brings in is old mail, never news, as
 *  D-403 marks a copy fetched again (`relisted`). No later start is offered: removing old copies is a purge, in Storage
 *  (D-403), and after one the mailbox's mail starts at the purge's date. */
import { RpcError, type MailHistory, type MailHistoryStart } from '@recued/contracts';
import { isCollectionRelist, type CollectionInstanceStore } from '../instance-store.js';
import { restartUnderCollectionLock, type CollectionRestartDeps } from '../../storage/copies-purge.js';

/** The window of a mailbox enrolled before slice 3 that stored none, in days back from now. */
export const DEFAULT_MAIL_BACKFILL_DAYS = 400;
const DAY_MS = 86_400_000;

/** A start as a caller sends it: a date (unix-ms) no later than now (a day's slack for a clock behind), or `'all'`.
 *  `undefined` when none is sent. */
export const parseMailHistoryStart = (value: unknown, now: number): MailHistoryStart | undefined => {
  if (value === undefined || value === null) return undefined;
  if (value === 'all') return 'all';
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > now + DAY_MS) {
    throw new RpcError('bad_request', 'history_from must be a date (unix-ms) no later than now, or "all"', 400);
  }
  return value;
};

/** A request naming a mailbox and a start, as the history rpcs take it. */
export const parseMailHistoryRequest = (args: unknown, now: number): { slug: string; from: MailHistoryStart } => {
  const request = (typeof args === 'object' && args !== null ? args : {}) as { slug?: unknown; history_from?: unknown };
  if (typeof request.slug !== 'string' || request.slug.length === 0) throw new RpcError('bad_request', 'Name the mailbox.', 400);
  const from = parseMailHistoryStart(request.history_from, now);
  if (from === undefined) throw new RpcError('bad_request', 'Name where the mailbox\'s history starts: a date, or "all".', 400);
  return { slug: request.slug, from };
};

/** Where a mailbox's mail starts now, from its row, as the mailbox lists (`listingStart`): its year setting (a date,
 *  or `null` for all mail), or, for a mailbox enrolled before slice 3, its window counted back from now; never before a
 *  purge's start date (D-403 `sync_from`), which is then the start (`purged`). */
export const mailHistoryOf = (config: Readonly<Record<string, unknown>> | undefined, now: number): MailHistory => {
  const stored = config?.history_from;
  const days = typeof config?.backfill_days === 'number' ? config.backfill_days : DEFAULT_MAIL_BACKFILL_DAYS;
  const start = stored === 'all' ? null
    : typeof stored === 'number' && Number.isFinite(stored) && stored > 0 ? stored : now - days * DAY_MS;
  const purge = config?.sync_from;
  return typeof purge === 'number' && Number.isFinite(purge) && purge > 0 && (start === null || purge > start)
    ? { from: purge, purged: true }
    : { from: start };
};

/** Whether `from` reaches further back than where a mailbox's mail starts now (`null`: all mail, nothing further). */
export const isEarlierHistory = (from: MailHistoryStart, current: number | null): boolean =>
  current !== null && (from === 'all' || from < current);

export class MailHistoryError extends Error {
  constructor(readonly code: 'not_found' | 'not_receiving' | 'not_earlier', message: string) {
    super(message);
    this.name = 'MailHistoryError';
  }
}

/** What moving a mailbox's start needs of the mail stack's enrol deps. */
export interface MailHistoryDeps extends CollectionRestartDeps {
  instances: CollectionRestartDeps['instances']
    & Pick<CollectionInstanceStore, 'get' | 'updateRelist' | 'updateSyncFrom' | 'updateHistoryFrom' | 'updateSentMail'>;
  now?: () => number;
}

/** Moves a mailbox's start further back under its lock (the one Re-sync and a sign-in hold), then starts it again: the
 *  start lists the window from the new start and reads only what the mailbox does not hold.
 *  - The re-list first (D-403 `config.relist`, until where the mail started): from the moment the start moves, a copy it
 *    lets in is old mail, never news. A re-list not yet done keeps its own `until`.
 *  - Then the start (`history_from`), and a purge's date with it, as Storage's "keep from" moves one back (all mail:
 *    cleared, since nothing before it stays purged).
 *  A start that does not happen now (a locked vault, the server's pause) is not an error: the re-list waits on the row
 *  for the next one. */
export const setMailHistoryFrom = async (
  deps: MailHistoryDeps,
  slug: string,
  from: MailHistoryStart,
  log?: (message: string) => void,
): Promise<MailHistory> => {
  let history: MailHistory | undefined;
  await restartUnderCollectionLock((platform) => (platform === 'mail' ? deps : undefined), log)('mail', slug, () => {
    const row = deps.instances.get('mail', slug);
    if (!row) throw new MailHistoryError('not_found', 'That mailbox is not connected.');
    if (row.adapter_type === 'smtp') throw new MailHistoryError('not_receiving', 'This account only sends: it has no mail to bring in.');
    const config = row.config as Record<string, unknown>;
    const now = deps.now?.() ?? Date.now();
    const current = mailHistoryOf(config, now).from;
    if (current === null) throw new MailHistoryError('not_earlier', 'This mailbox already reads all its mail.');
    if (!isEarlierHistory(from, current)) {
      throw new MailHistoryError('not_earlier', 'Choose a start before the one this mailbox has. Older copies are removed by a purge, in Storage.');
    }
    const pending = isCollectionRelist(config.relist) ? config.relist : undefined;
    // All mail has no date: the re-list names the first one. Only its `until` decides what is fetched again.
    const relist = { from: from === 'all' ? 1 : from, until: Math.max(current, pending?.until ?? 0) };
    if (!deps.instances.updateRelist?.('mail', slug, relist)) throw new Error(`mail:${slug} has no row`);
    if (!deps.instances.updateHistoryFrom?.('mail', slug, from)) throw new Error(`mail:${slug} has no row`);
    const purge = config.sync_from;
    if (typeof purge === 'number' && purge > 0 && !deps.instances.updateSyncFrom?.('mail', slug, from === 'all' ? null : from)) {
      throw new Error(`mail:${slug} has no row`);
    }
    history = mailHistoryOf(deps.instances.get('mail', slug)?.config as Record<string, unknown> | undefined, now);
  });
  return history!;
};

/** How long before a mailbox's last sync an email it does not hold may have come in and still be news: an IMAP date is cut
 *  to the second, and a mail server's clock may be off. */
const LAST_SYNC_SLACK_MS = 3_600_000;

/** 2026-12-24 — brings in the sent mail of a mailbox, over IMAP or at Outlook, that reads its inbox alone, as its setup did
 *  until then: without it no email of its owner can be followed up. Written under the mailbox's lock, then it starts
 *  again: it reads the folder its server marks as Sent too, from where the mailbox's history starts (the re-list). What
 *  they sent before now is old mail, never news (`sent_mail_since`); the re-list's `until` is the mailbox's last sync, so
 *  an email that reached the inbox since is news as ever. */
export const addMailSentFolder = async (deps: MailHistoryDeps, slug: string, log?: (message: string) => void): Promise<void> => {
  await restartUnderCollectionLock((platform) => (platform === 'mail' ? deps : undefined), log)('mail', slug, () => {
    const row = deps.instances.get('mail', slug);
    if (!row) throw new RpcError('not_found', 'That mailbox is not connected.', 404);
    if (row.adapter_type !== 'imap' && row.adapter_type !== 'graph') throw new RpcError('failed_precondition', 'This mailbox brings in its sent mail already.', 409);
    const now = deps.now?.() ?? Date.now();
    const config = row.config as Record<string, unknown>;
    const from = mailHistoryOf(config, now).from ?? 1;
    const pending = isCollectionRelist(config.relist) ? config.relist : undefined;
    const until = Math.max(from + 1, (row.last_synced_at ?? 0) - LAST_SYNC_SLACK_MS, pending?.until ?? 0);
    if (!deps.instances.updateRelist?.('mail', slug, { from, until }) || !deps.instances.updateSentMail?.('mail', slug, now)) {
      throw new Error(`mail:${slug} has no row`);
    }
  });
};
