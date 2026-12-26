import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, zonedWallClockToEpochMs, zoneOffsetMsAt, type ExpectedFileTiming,
  type ExpectedFileView, type ExpectedFilesView, type ExpectedFileInput, type ExpectedCsvSource, type ExpectedCsvReport,
} from '@recued/contracts';
import type { CsvTable } from '@recued/transforms';
import { compareCsv, csvBaseline, csvIssue, csvSettings, readExpectedCsv, type ExpectedCsvReader } from './expected-csv.js';
import type { NotificationBlock } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import { PUSH_GRACE_MS, settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';
import type { PreapprovalCodec } from './storage/preapproval-codec.js';
import type { createExpectedFileSources, ExpectedSource } from './expected-file-sources.js';

interface Watch extends ExpectedSource {
  view: ExpectedFileView;
  created: number;
  notified?: number;
  activity?: string;
}

const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const DAY = 86400000;

/** Boundaries in the owner's calendar. Always derive the day of the month
 * from the original choice, so February never shifts March's deadline. */
export const expectedWindow = (s: ExpectedFileTiming, now: number) => {
  const today = new Date(now + zoneOffsetMsAt(now, s.time_zone));
  const occurrence = (offset: number) => {
    const month = today.getUTCMonth() + offset;
    const year = today.getUTCFullYear();
    const midnight = s.frequency === 'monthly'
      ? Date.UTC(year, month, Math.min(s.day!, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()))
      : Date.UTC(year, today.getUTCMonth(), today.getUTCDate()) + DAY * (s.frequency === 'daily'
        ? offset : s.day! - today.getUTCDay() + 7 * offset);
    const wall = new Date(midnight).toISOString().slice(0, 10) + 'T' + s.time;
    const epoch = zonedWallClockToEpochMs(wall, s.time_zone);
    if (epoch === null) return invalid('Choose a valid time and time zone.');
    // In a spring gap, use the later instant rather than notifying early.
    return epoch + Math.max(0, Date.parse(wall + 'Z') - (epoch + zoneOffsetMsAt(epoch, s.time_zone)));
  };
  const base = occurrence(0) > now ? -1 : 0;
  return { previous: occurrence(base - 1), due: occurrence(base), next: occurrence(base + 1) };
};

export const createExpectedFiles = (deps: {
  db: Database.Database;
  codec: PreapprovalCodec;
  files: ReturnType<typeof createExpectedFileSources>;
  timeZone: () => string;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  publicUrl?: () => string | null;
  canRun: () => boolean;
  now?: () => number;
  readCsv?: ExpectedCsvReader;
}) => {
  const { db, files, codec } = deps;
  const now = deps.now ?? Date.now;
  db.exec('CREATE TABLE IF NOT EXISTS server_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  const prefix = 'expected-file.';
  const read = db.prepare("SELECT value FROM server_state WHERE key GLOB 'expected-file.*' ORDER BY key");
  const one = db.prepare('SELECT value FROM server_state WHERE key = ?');
  const decode = (row: { value: string }) => codec.openSync!(row.value) as Watch;
  const all = (): Watch[] => (read.all() as { value: string }[]).map(decode);
  const currentWatch = (id: string) => {
    const row = one.get(prefix + id) as { value: string } | undefined;
    return row && decode(row);
  };
  const put = db.prepare('INSERT OR REPLACE INTO server_state (key,value,updated_at) VALUES (?,?,?)');
  const save = (watch: Watch) => put.run(prefix + watch.view.id, codec.sealSync(watch), now());
  const remove = db.prepare('DELETE FROM server_state WHERE key = ?');
  const list = (): ExpectedFilesView => ({ watches: all().map(w => w.view), sources: files.sources(), time_zone: deps.timeZone() });
  const csvKey = (id: string) => 'expected-csv.' + id;
  const persist = db.transaction((watch: Watch, table?: CsvTable) => {
    if (table) put.run(csvKey(watch.view.id), codec.sealSync(table), now());
    save(watch);
  });
  const example = (input: ExpectedCsvSource) => {
    const found = files.example(input.slug, input.record_id);
    if (!found || found.example.version !== input.version) return invalid('The example changed. Choose the file again.');
    return found;
  };
  const sample = async (input: ExpectedCsvSource, authorize: () => void) => {
    if (!/\.csv$/i.test(example(input).example.filename)) return invalid('Choose a CSV file.');
    const csv = await readExpectedCsv(deps.readCsv, input.record_id);
    authorize();
    example(input);
    return csv;
  };
  const preview = async (input: ExpectedCsvSource, authorize = codec.assertUnlocked) => {
    const { table, hash } = await sample(input, authorize);
    return { rows: table.rows.length, columns: table.columns, hash };
  };
  const add = async (input: ExpectedFileInput, authorize = codec.assertUnlocked): Promise<ExpectedFileView> => {
    const { time, frequency, day, time_zone } = input;
    if (time_zone !== deps.timeZone() || typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      || !(frequency === 'daily' ? day === undefined : typeof day === 'number' && Number.isInteger(day)
        && (frequency === 'weekly' ? day >= 0 && day <= 6 : frequency === 'monthly' && day >= 1 && day <= 31))) {
      return invalid('Check the repeat day, time and server time zone.');
    }
    const csv = input.csv ? await sample(input, authorize) : undefined;
    if (csv && csv.hash !== input.csv?.hash) return invalid('The CSV changed. Choose the file again.');
    const rule = csv && input.csv && csvSettings(input.csv, csv.table.columns);
    const baseline = csv && rule ? csvBaseline(csv.table, rule) : undefined;
    const found = example(input);
    const saved = all();
    const existing = saved.find(w => w.key === found.source.key && w.location === found.source.location);
    if (existing) {
      const v = existing.view;
      if (v.frequency === frequency && v.day === day && v.time === time && v.time_zone === time_zone
        && JSON.stringify(v.csv) === JSON.stringify(rule)) return v;
      return invalid('You already expect this file. Stop that check before changing its settings.');
    }
    if (saved.length >= 50) return invalid('You can check up to 50 expected files. Stop an existing check first.');
    const created = now();
    const { filename, source, pattern } = found.example;
    const timing = { frequency, time, time_zone, ...(day === undefined ? {} : { day }) };
    const view: ExpectedFileView = { id: randomUUID(), ...timing, filename, source, pattern, status: 'waiting',
      due_at: expectedWindow(timing, created).next };
    if (rule) view.csv = rule;
    persist({ view, ...found.source, created }, baseline);
    return view;
  };

  type Arrival = Exclude<ReturnType<typeof files.check>, string>;
  const matches = (w: Watch, window: ReturnType<typeof expectedWindow>, at: number) => {
    const after = Math.max(window.previous, w.created, w.view.last_arrival_at ?? 0);
    return files.check(w, after, window.due, at, !!w.view.csv);
  };
  const inspect = async (w: Watch, arrival: Arrival, window: ReturnType<typeof expectedWindow>) => {
    const v = w.view;
    const csv = await readExpectedCsv(deps.readCsv, arrival.example.record_id);
    const table = csvBaseline(csv.table, v.csv!, { ...window, zone: v.time_zone });
    const row = one.get(csvKey(v.id)) as { value: string } | undefined;
    if (!row) return invalid('The saved comparison is unavailable. Set up this check again.');
    const baseline = codec.openSync!(row.value) as CsvTable;
    const changes = compareCsv(baseline, table, v.csv!, [v.id, window.due, arrival.example.version, csv.hash]);
    return { table, changes };
  };
  // A read can yield to a stop, an acceptance, a folder change or a newer arrival.
  const stillCurrent = (w: Watch, found: Arrival, window: ReturnType<typeof expectedWindow>) => {
    if (stopped || !deps.canRun() || now() >= window.next || JSON.stringify(currentWatch(w.view.id)) !== JSON.stringify(w)) return false;
    const latest = matches(w, window, now());
    return typeof latest !== 'string' && latest.example.version === found.example.version && latest.at === found.at;
  };
  const settle = (w: Watch, arrival: Arrival, next: number) => {
    w.view.status = 'arrived';
    w.view.last_arrival_at = arrival.at;
    w.view.due_at = next;
    delete w.view.report;
    delete w.activity;
  };
  const accept = async (id: string, token: string, authorize = codec.assertUnlocked) => {
    const stale = () => invalid('The report changed. Check the latest comparison before accepting it.');
    const w = currentWatch(id);
    if (!w?.view.csv || w.view.report?.changes?.token !== token || !deps.canRun()) return stale();
    const window = expectedWindow(w.view, now());
    if (window.due !== w.view.due_at) return stale();
    const found = matches(w, window, now());
    if (typeof found === 'string') return stale();
    const { changes, table } = await inspect(w, found, window);
    authorize();
    if (changes?.token !== token || !stillCurrent(w, found, window)) return stale();
    settle(w, found, window.next);
    persist(w, table);
    return w.view;
  };
  const evaluate = async (w: Watch, at: number) => {
    const v = w.view;
    if (v.due_at > at) return;
    const window = expectedWindow(v, at);
    if (window.due <= w.created) return;
    let result: ReturnType<typeof files.check>;
    try { result = matches(w, window, at); } catch { result = 'checking'; }
    let report: ExpectedCsvReport | undefined;
    if (typeof result !== 'string') {
      if (v.csv) {
        const received = { filename: result.example.filename, at: result.at };
        try {
          const { changes } = await inspect(w, result, window);
          if (changes) report = { ...received, changes };
        } catch (e) { report = { ...received, issue: csvIssue(e) }; }
        if (!stillCurrent(w, result, window)) return;
      }
      if (!report) {
        settle(w, result, window.next);
        save(w);
        return;
      }
    }
    const status = typeof result === 'string' ? result : 'review';
    if (v.due_at === window.due && v.status === status && JSON.stringify(v.report) === JSON.stringify(report)) return;
    if (v.due_at !== window.due) delete w.activity;
    v.status = status;
    if (report) v.report = report;
    else delete v.report;
    v.due_at = window.due;
    if (status !== 'checking' && w.notified !== window.due) w.activity ??= randomUUID();
    save(w);
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  let running: Promise<void> | undefined;
  let pushing = false;
  const tick = (): Promise<void> => {
    if (stopped || !deps.canRun()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      for (const item of all()) {
        if (stopped || !deps.canRun()) return;
        // A previous push may have yielded while the owner removed this watch.
        const w = currentWatch(item.view.id);
        if (!w) continue;
        await evaluate(w, now());
        const id = w.activity;
        if (!id || (w.view.status !== 'missing' && w.view.status !== 'review')
          || stopped || !deps.canRun() || currentWatch(w.view.id)?.activity !== id) continue;
        const link = '#today';
        const base = deps.publicUrl?.();
        const message = { title: w.view.status === 'review' ? 'An expected report needs review' : 'An expected file is late',
          text: 'Open Today to check the file and its source.',
          ...(base ? { link_url: base + '/' + link } : {}) };
        await deps.auditLog.logActivity({ activity_id: id, timestamp: w.view.due_at, action: 'notification_fired',
          target: w.view.id, detail: JSON.stringify({ ...message, link_url: message.link_url ?? link }) });
        if (stopped || !deps.canRun()) return;
        const current = currentWatch(w.view.id);
        if (current?.activity !== id) continue;
        await evaluate(current, now());
        if (stopped || !deps.canRun() || current.activity !== id || current.view.status !== w.view.status
          || JSON.stringify(currentWatch(w.view.id)) !== JSON.stringify(current)) continue;
        // Claim after durable history and before the first external delivery.
        current.notified = current.view.due_at;
        delete current.activity;
        save(current);
        pushing = true;
        try { await deps.notifier.notify(message, undefined, { persisted_activity_id: id, ui_link_url: link }); }
        finally { pushing = false; }
      }
    })().catch(() => { console.warn('[expected-files] Could not finish checking expected files.'); })
      .finally(() => { running = undefined; });
    return running;
  };
  return {
    assertUnlocked: codec.assertUnlocked, list, add, preview, accept, examples: files.examples, tick,
    remove: (id: string) => db.transaction(() => {
      remove.run(csvKey(id));
      return { removed: remove.run(prefix + id).changes !== 0 };
    })(),
    start() {
      if (stopped || timer) return;
      timer = setInterval(() => { void tick(); }, 60_000);
      timer.unref();
      void tick();
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      if (running) await settleWithin(running, pushing ? PUSH_GRACE_MS : STOP_GRACE_MS);
    },
  };
};

export type ExpectedFiles = ReturnType<typeof createExpectedFiles>;
