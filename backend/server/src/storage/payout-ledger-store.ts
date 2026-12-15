/** D-410 slice 8, part 2 — Recued's own ledger of payouts (spec §3.6, §8; §3.4, 10-12).
 *
 *  The gate keeps each Pay out and Refund that went through, read back from the vendor (`keepPayouts`,
 *  `catalog-gateway.ts`), and reads it before a Pay out that names a record its vendor cannot show, so that record is
 *  paid once (`refusalAgainstPayouts`). A payout the vendor later shows paid nothing is marked failed when it is read
 *  again, and no longer pays its record.
 *
 *  ⛔ A HASH OF THE PAYEE, NEVER THE PAYEE (§3.6). The gate hands over a payee's key (`payeeKeyOf`: an id, or a bank
 *  account in canonical form); the store keeps its SHA-256 only, and the id alone as the label the owner is shown. A
 *  bank account has no label.
 *
 *  One row per payout, so it grows with payouts, never with reads: a payout the vendor answered twice (a retry with the
 *  same idempotency key returns the first) is one payout, kept once, by what it is read back with. Kept: what it vouches
 *  against is money that moved.
 *
 *  D-410 slice 9 — what the owner's lifts read (§3.6, §4): which payouts the owner approved, each with the sums as they
 *  stood with it (the most the owner approved is the highest of those), and a second table of payees whose payment
 *  settings changed through Recued, kept as that it happened and whether the owner approved it, by the payee's hash. */
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  PAYOUT_DIFFERENCES, PAYOUT_STATUSES, PAYOUT_SUM_WINDOWS_MS, isPayoutLedgerTerm,
  type NewPayoutLedgerEntry, type PayeeSettingsChange, type PayoutDifference, type PayoutLedgerEntry, type PayoutLedgerHooks,
  type PayoutLiftFacts, type PayoutLiftQuery, type PayoutLiftSums, type PayoutRecordRef, type PayoutStatus, type PayoutSums,
  type PayoutSumsScope, type SettlesRecord,
} from '@recued/contracts';

const TABLE = 'payout_ledger';
/** D-410 slice 9 — payees whose payment settings changed through Recued. */
const CHANGES = 'payout_payee_changes';

export interface PayoutLedgerStore extends PayoutLedgerHooks {
  /** One payout, by its id. */
  get(payout_id: string): PayoutLedgerEntry | undefined;
  /** The payouts one automation made, newest first. */
  forAutomation(automation_id: string, limit?: number): PayoutLedgerEntry[];
  /** D-410 slice 8, part 3 — told of each payout as it is kept, or read again with a new outcome: what a payout that
   *  read back different does next is the listener's (`payout-read-back-notice.ts`). A listener's throw is its own. */
  onRecorded(listener: (entry: PayoutLedgerEntry) => void): void;
  /** The sums (§3.6): what was paid to a payee, by an automation or in a case, over the last 24 hours and 30 days. */
  sums(scope: PayoutSumsScope, now: number): PayoutSums;
  /** D-410 slice 9 — what the lifts read about one payee (§3.6). */
  liftFacts(query: PayoutLiftQuery): PayoutLiftFacts;
  payeeChanged(change: PayeeSettingsChange): void;
}

interface Row {
  payout_id: string; operation_id: string; catalog_slug: string; connection: string; term: string;
  payee_hash: string | null; payee_label: string | null; amount_minor: string | null; currency: string | null;
  settles_kind: string | null; settles_id: string | null; status: string; differs: string | null;
  read_back_op: string | null; read_back_args: string | null; run_id: string | null; automation_id: string | null;
  case_id: string | null; actor: string; channel: string; at: number; read_at: number | null;
  approved_by_owner?: number | null; approved_sums?: string | null;
}

const payeeHash = (payee_key: string): string => createHash('sha256').update(payee_key).digest('hex');

const parseJson = (text: string | null): unknown => {
  if (text === null) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
};

const entryOf = (row: Row): PayoutLedgerEntry | undefined => {
  if (!isPayoutLedgerTerm(row.term) || !(PAYOUT_STATUSES as readonly string[]).includes(row.status)) return undefined;
  const differs = parseJson(row.differs);
  const args = parseJson(row.read_back_args);
  return {
    payout_id: row.payout_id, operation_id: row.operation_id, catalog_slug: row.catalog_slug, connection: row.connection,
    term: row.term, status: row.status as PayoutStatus, actor: row.actor, channel: row.channel, at: row.at,
    ...(row.payee_label !== null ? { payee_label: row.payee_label } : {}),
    ...(row.amount_minor !== null ? { amount_minor: row.amount_minor } : {}),
    ...(row.currency !== null ? { currency: row.currency } : {}),
    ...(row.settles_kind !== null ? { settles_kind: row.settles_kind as SettlesRecord } : {}),
    ...(row.settles_id !== null ? { settles_id: row.settles_id } : {}),
    ...(Array.isArray(differs)
      ? { differs: differs.filter((d): d is PayoutDifference => (PAYOUT_DIFFERENCES as readonly unknown[]).includes(d)) } : {}),
    ...(row.read_back_op !== null ? { read_back_op: row.read_back_op } : {}),
    ...(args !== null && typeof args === 'object' && !Array.isArray(args) ? { read_back_args: args as Record<string, unknown> } : {}),
    ...(row.run_id !== null ? { run_id: row.run_id } : {}),
    ...(row.automation_id !== null ? { automation_id: row.automation_id } : {}),
    ...(row.case_id !== null ? { case_id: row.case_id } : {}),
    ...(row.read_at !== null ? { read_at: row.read_at } : {}),
    ...(row.approved_by_owner === 1 ? { approved_by_owner: true } : {}),
  };
};

/** D-410 slice 9 — the sums an approved payout's row keeps, as they stood with it, in its own currency. */
interface ApprovedSums {
  readonly payee?: { readonly day?: string; readonly month?: string };
  readonly automation?: { readonly day?: string; readonly month?: string };
}

const digitsOr = (value: unknown): bigint | undefined =>
  typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : undefined;

export const createPayoutLedgerStore = (
  db: Database.Database,
  options: { readonly now?: () => number; readonly newId?: () => string } = {},
): PayoutLedgerStore => {
  const now = options.now ?? Date.now;
  const newId = options.newId ?? (() => `pay_${randomUUID()}`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      payout_id TEXT PRIMARY KEY,
      operation_id TEXT NOT NULL,
      catalog_slug TEXT NOT NULL,
      connection TEXT NOT NULL,
      term TEXT NOT NULL,
      payee_hash TEXT,
      payee_label TEXT,
      amount_minor TEXT,
      currency TEXT,
      settles_kind TEXT,
      settles_id TEXT,
      status TEXT NOT NULL,
      differs TEXT,
      read_back_op TEXT,
      read_back_args TEXT,
      run_id TEXT,
      automation_id TEXT,
      case_id TEXT,
      actor TEXT NOT NULL,
      channel TEXT NOT NULL,
      at INTEGER NOT NULL,
      read_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS ${TABLE}_record ON ${TABLE} (catalog_slug, connection, settles_kind, settles_id, at);
    CREATE INDEX IF NOT EXISTS ${TABLE}_payee ON ${TABLE} (payee_hash, at);
    CREATE INDEX IF NOT EXISTS ${TABLE}_automation ON ${TABLE} (automation_id, at);
    CREATE INDEX IF NOT EXISTS ${TABLE}_case ON ${TABLE} (case_id, at);
    CREATE TABLE IF NOT EXISTS ${CHANGES} (
      payee_hash TEXT NOT NULL,
      catalog_slug TEXT NOT NULL,
      connection TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      by_owner INTEGER NOT NULL,
      run_id TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ${CHANGES}_payee ON ${CHANGES} (payee_hash, at);
  `);
  // D-410 slice 9 — a ledger kept before the lifts gains their two columns; its payouts were approved by nobody known.
  const columns = new Set((db.prepare(`PRAGMA table_info(${TABLE})`).all() as Array<{ name: string }>).map((c) => c.name));
  if (!columns.has('approved_by_owner')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN approved_by_owner INTEGER`);
  if (!columns.has('approved_sums')) db.exec(`ALTER TABLE ${TABLE} ADD COLUMN approved_sums TEXT`);
  db.exec(`CREATE INDEX IF NOT EXISTS ${TABLE}_lift ON ${TABLE} (catalog_slug, connection, payee_hash, term, at)`);
  const insert = db.prepare(`INSERT INTO ${TABLE} (payout_id, operation_id, catalog_slug, connection, term, payee_hash,
    payee_label, amount_minor, currency, settles_kind, settles_id, status, differs, read_back_op, read_back_args, run_id,
    automation_id, case_id, actor, channel, at, read_at, approved_by_owner)
    VALUES (@payout_id, @operation_id, @catalog_slug, @connection, @term, @payee_hash, @payee_label, @amount_minor,
    @currency, @settles_kind, @settles_id, @status, @differs, @read_back_op, @read_back_args, @run_id, @automation_id,
    @case_id, @actor, @channel, @at, @read_at, @approved_by_owner)`);
  // D-410 slice 9 — the lifts' reads (§3.6): a payee at one connection of one catalog, for one term, in one currency.
  const keepApprovedSums = db.prepare(`UPDATE ${TABLE} SET approved_sums = ? WHERE payout_id = ?`);
  const lastApproved = db.prepare(`SELECT at FROM ${TABLE} WHERE term = ? AND catalog_slug = ? AND connection = ?
    AND payee_hash = ? AND approved_by_owner = 1 AND status IN ('paid', 'unread') ORDER BY at DESC, rowid DESC LIMIT 1`);
  const differsSince = db.prepare(`SELECT 1 FROM ${TABLE} WHERE term = ? AND catalog_slug = ? AND connection = ?
    AND payee_hash = ? AND status = 'differs' AND at > ? LIMIT 1`);
  const changesSince = db.prepare(`SELECT by_owner FROM ${CHANGES} WHERE payee_hash = ? AND at > ?`);
  const paidToHere = db.prepare(`SELECT amount_minor, at FROM ${TABLE} WHERE term = ? AND catalog_slug = ?
    AND connection = ? AND payee_hash = ? AND currency = ? AND status != 'failed' AND at >= ? AND amount_minor IS NOT NULL`);
  const paidByIn = db.prepare(`SELECT amount_minor, at FROM ${TABLE} WHERE term = ? AND automation_id = ? AND currency = ?
    AND status != 'failed' AND at >= ? AND amount_minor IS NOT NULL`);
  const approvedToHere = db.prepare(`SELECT approved_sums FROM ${TABLE} WHERE term = ? AND catalog_slug = ?
    AND connection = ? AND payee_hash = ? AND currency = ? AND approved_by_owner = 1 AND approved_sums IS NOT NULL`);
  const approvedByIn = db.prepare(`SELECT approved_sums FROM ${TABLE} WHERE term = ? AND automation_id = ? AND currency = ?
    AND approved_by_owner = 1 AND approved_sums IS NOT NULL`);
  const insertChange = db.prepare(`INSERT INTO ${CHANGES} (payee_hash, catalog_slug, connection, operation_id, by_owner,
    run_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  /** One window pair over rows of one currency, ending `at`: money is never rounded, an amount not whole digits left out. */
  const windowed = (rows: Array<{ amount_minor: string; at: number }>, at: number): { day: bigint; month: bigint } => {
    let day = 0n;
    let month = 0n;
    for (const row of rows) {
      const amount = digitsOr(row.amount_minor);
      if (amount === undefined || row.at < at - PAYOUT_SUM_WINDOWS_MS.month) continue;
      month += amount;
      if (row.at > at - PAYOUT_SUM_WINDOWS_MS.day) day += amount;
    }
    return { day, month };
  };
  /** The most the owner approved over each window: the highest of the sums kept with their approved payouts. */
  const highest = (rows: Array<{ approved_sums: string }>, whose: 'payee' | 'automation') => {
    let day: bigint | undefined;
    let month: bigint | undefined;
    for (const row of rows) {
      const sums = parseJson(row.approved_sums) as ApprovedSums | undefined;
      const d = digitsOr(sums?.[whose]?.day);
      const m = digitsOr(sums?.[whose]?.month);
      if (d !== undefined && (day === undefined || d > day)) day = d;
      if (m !== undefined && (month === undefined || m > month)) month = m;
    }
    return { ...(day !== undefined ? { approved_day: day } : {}), ...(month !== undefined ? { approved_month: month } : {}) };
  };
  // A record's payouts to its payee, and those whose payee Recued does not know, which may be it.
  const byRecordAndPayee = db.prepare(`SELECT * FROM ${TABLE} WHERE catalog_slug = ? AND connection = ? AND settles_kind = ?
    AND settles_id = ? AND (payee_hash = ? OR payee_hash IS NULL) ORDER BY at DESC, rowid DESC`);
  const byRecord = db.prepare(`SELECT * FROM ${TABLE} WHERE catalog_slug = ? AND connection = ? AND settles_kind = ?
    AND settles_id = ? ORDER BY at DESC, rowid DESC`);
  const markFailed = db.prepare(`UPDATE ${TABLE} SET status = 'failed', read_at = ? WHERE payout_id = ?`);
  const sameVendorPayout = db.prepare(`SELECT payout_id FROM ${TABLE} WHERE catalog_slug = ? AND connection = ?
    AND operation_id = ? AND read_back_op = ? AND read_back_args = ? LIMIT 1`);
  const readAgain = db.prepare(`UPDATE ${TABLE} SET status = ?, differs = ?, read_at = ? WHERE payout_id = ?`);
  const byId = db.prepare(`SELECT * FROM ${TABLE} WHERE payout_id = ?`);
  const byAutomation = db.prepare(`SELECT * FROM ${TABLE} WHERE automation_id = ? ORDER BY at DESC, rowid DESC LIMIT ?`);
  // D-410 slice 8, part 3 — the sums (§3.6): what was paid in the last 30 days, a payout that paid nothing left out.
  const paidSince = (column: 'payee_hash' | 'automation_id' | 'case_id') => db.prepare(`SELECT currency, amount_minor, at
    FROM ${TABLE} WHERE term = ? AND ${column} = ? AND status != 'failed' AND at >= ?
    AND currency IS NOT NULL AND amount_minor IS NOT NULL`);
  const paidTo = paidSince('payee_hash');
  const paidBy = paidSince('automation_id');
  const paidIn = paidSince('case_id');
  const entries = (rows: unknown[]): PayoutLedgerEntry[] =>
    (rows as Row[]).flatMap((row) => { const entry = entryOf(row); return entry === undefined ? [] : [entry]; });
  const listeners: Array<(entry: PayoutLedgerEntry) => void> = [];
  const told = (payout_id: string): void => {
    const row = byId.get(payout_id) as Row | undefined;
    const entry = row === undefined ? undefined : entryOf(row);
    if (entry === undefined) return;
    for (const listener of listeners) {
      try { listener(entry); } catch { /* the payout is kept either way */ }
    }
  };
  return {
    forRecord: (ref: PayoutRecordRef) => entries(ref.payee_key !== undefined
      ? byRecordAndPayee.all(ref.catalog_slug, ref.connection, ref.settles_kind, ref.settles_id, payeeHash(ref.payee_key))
      : byRecord.all(ref.catalog_slug, ref.connection, ref.settles_kind, ref.settles_id)),
    record: (entry: NewPayoutLedgerEntry) => {
      const at = now();
      const read_back_args = entry.read_back_args !== undefined ? JSON.stringify(entry.read_back_args) : null;
      const differs = entry.differs !== undefined && entry.differs.length > 0 ? JSON.stringify(entry.differs) : null;
      // The vendor's same payout again: kept once, with how it reads back now when it could be read.
      const same = entry.read_back_op === undefined || read_back_args === null ? undefined
        : sameVendorPayout.get(entry.catalog_slug, entry.connection, entry.operation_id, entry.read_back_op, read_back_args) as
          { payout_id: string } | undefined;
      if (same !== undefined) {
        if (entry.status !== 'unread') {
          readAgain.run(entry.status, differs, at, same.payout_id);
          told(same.payout_id);
        }
        return same.payout_id;
      }
      const payout_id = newId();
      insert.run({
        payout_id, operation_id: entry.operation_id, catalog_slug: entry.catalog_slug, connection: entry.connection,
        term: entry.term, payee_hash: entry.payee_key !== undefined ? payeeHash(entry.payee_key) : null,
        payee_label: entry.payee_label ?? null, amount_minor: entry.amount_minor ?? null, currency: entry.currency ?? null,
        settles_kind: entry.settles_kind ?? null, settles_id: entry.settles_id ?? null, status: entry.status,
        differs, read_back_op: entry.read_back_op ?? null, read_back_args,
        run_id: entry.run_id ?? null, automation_id: entry.automation_id ?? null, case_id: entry.case_id ?? null,
        actor: entry.actor, channel: entry.channel, at,
        // Read back as it was kept, unless it could not be.
        read_at: entry.status === 'unread' ? null : at,
        approved_by_owner: entry.approved_by_owner === true ? 1 : null,
      });
      // D-410 slice 9 — an approved payout keeps the sums as they stood with it: its payee's here, and its automation's.
      if (entry.approved_by_owner === true && entry.payee_key !== undefined && entry.currency !== undefined) {
        const payee = windowed(paidToHere.all(entry.term, entry.catalog_slug, entry.connection, payeeHash(entry.payee_key),
          entry.currency, at - PAYOUT_SUM_WINDOWS_MS.month) as Array<{ amount_minor: string; at: number }>, at);
        const automation = entry.automation_id === undefined ? undefined
          : windowed(paidByIn.all(entry.term, entry.automation_id, entry.currency, at - PAYOUT_SUM_WINDOWS_MS.month) as
            Array<{ amount_minor: string; at: number }>, at);
        const kept: ApprovedSums = {
          payee: { day: payee.day.toString(), month: payee.month.toString() },
          ...(automation !== undefined ? { automation: { day: automation.day.toString(), month: automation.month.toString() } } : {}),
        };
        keepApprovedSums.run(JSON.stringify(kept), payout_id);
      }
      told(payout_id);
      return payout_id;
    },
    markFailed: (payout_id: string) => { markFailed.run(now(), payout_id); },
    get: (payout_id: string) => { const row = byId.get(payout_id) as Row | undefined; return row === undefined ? undefined : entryOf(row); },
    forAutomation: (automation_id: string, limit = 100) => entries(byAutomation.all(automation_id, limit)),
    onRecorded: (listener) => { listeners.push(listener); },
    sums: (scope: PayoutSumsScope, at: number): PayoutSums => {
      const since = at - PAYOUT_SUM_WINDOWS_MS.month;
      const rows = ('payee_key' in scope ? paidTo.all(scope.term, payeeHash(scope.payee_key), since)
        : 'automation_id' in scope ? paidBy.all(scope.term, scope.automation_id, since)
          : paidIn.all(scope.term, scope.case_id, since)) as Array<{ currency: string; amount_minor: string; at: number }>;
      const day = new Map<string, bigint>();
      const month = new Map<string, bigint>();
      for (const row of rows) {
        // Money is never rounded: an amount that is not whole digits is not added.
        if (!/^\d+$/.test(row.amount_minor)) continue;
        const amount = BigInt(row.amount_minor);
        month.set(row.currency, (month.get(row.currency) ?? 0n) + amount);
        if (row.at > at - PAYOUT_SUM_WINDOWS_MS.day) day.set(row.currency, (day.get(row.currency) ?? 0n) + amount);
      }
      const digits = (sums: Map<string, bigint>) => Object.fromEntries([...sums].map(([currency, sum]) => [currency, sum.toString()]));
      return { day: digits(day), month: digits(month) };
    },
    liftFacts: (query: PayoutLiftQuery): PayoutLiftFacts => {
      const hash = payeeHash(query.payee_key);
      const last = lastApproved.get(query.term, query.catalog_slug, query.connection, hash) as { at: number } | undefined;
      // Since the owner's last approved payout to them; with none, ever.
      const since = last?.at ?? -1;
      const changes = changesSince.all(hash, since) as Array<{ by_owner: number }>;
      const from = query.now - PAYOUT_SUM_WINDOWS_MS.month;
      const payee: PayoutLiftSums = {
        ...windowed(paidToHere.all(query.term, query.catalog_slug, query.connection, hash, query.currency, from) as
          Array<{ amount_minor: string; at: number }>, query.now),
        ...highest(approvedToHere.all(query.term, query.catalog_slug, query.connection, hash, query.currency) as
          Array<{ approved_sums: string }>, 'payee'),
      };
      const automation: PayoutLiftSums | undefined = query.automation_id === undefined ? undefined : {
        ...windowed(paidByIn.all(query.term, query.automation_id, query.currency, from) as
          Array<{ amount_minor: string; at: number }>, query.now),
        ...highest(approvedByIn.all(query.term, query.automation_id, query.currency) as Array<{ approved_sums: string }>,
          'automation'),
      };
      return {
        ...(last !== undefined ? { approved_at: last.at } : {}),
        differs_since: differsSince.get(query.term, query.catalog_slug, query.connection, hash, since) !== undefined,
        settings_changed_since: changes.length > 0,
        settings_changed_by_owner_only: changes.length > 0 && changes.every((change) => change.by_owner === 1),
        payee,
        ...(automation !== undefined ? { automation } : {}),
      };
    },
    payeeChanged: (change: PayeeSettingsChange) => {
      insertChange.run(payeeHash(change.payee_key), change.catalog_slug, change.connection, change.operation_id,
        change.by_owner ? 1 : 0, change.run_id ?? null, now());
    },
  };
};
