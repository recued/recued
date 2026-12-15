import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  calendarWallClockCandidates, DAY_MS, localDayAsDateOnly, RpcError,
  type WebhookDeliveryExpectation, type WebhookDeliveryExpectationSetRequest, type WebhookDeliveryExpectationSettings,
} from '@recued/contracts';

type Ingress = {
  ingress_id: string; display_name: string; environment: string; intake_state: string;
  enabled_at: number | null; selected_event_types_json: string;
};
type Row = { ingress_id: string; revision: string; settings_json: string; configured_at: number };
type Window = { day: number; starts_at: number; cutoff_at: number; enabled_at: number };
type Observation = { received_at: number | null; delivery_id: string | null; notice_claimed_at: number | null };

export interface MissingWebhookDelivery {
  ingress_id: string;
  label: string;
  event_type: string;
  cutoff_at: number;
  time_zone: string;
  activity_id: string;
}

const badSettings = () => new RpcError('bad_request', 'Choose a webhook event, at least one day, a cutoff time, and a time zone.', 400);
const settingsOf = (raw: unknown, ingress: Ingress): WebhookDeliveryExpectationSettings => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badSettings();
  const { event_type, weekdays, cutoff, time_zone } = raw as Record<string, unknown>;
  if (typeof event_type !== 'string' || typeof cutoff !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/u.test(cutoff)
    || typeof time_zone !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{0,127}$/u.test(time_zone)
    || !Array.isArray(weekdays) || weekdays.length === 0 || weekdays.length > 7
    || !weekdays.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) throw badSettings();
  if (!selected(ingress, event_type)) throw new RpcError('resource_changed', 'Choose an event this webhook currently takes.', 409);
  try { new Intl.DateTimeFormat('en', { timeZone: time_zone }); } catch { throw badSettings(); }
  return { event_type, weekdays: [...new Set(weekdays)].sort((a, b) => a - b), cutoff, time_zone };
};
const supported = (ingress: Ingress): boolean => ingress.environment !== 'test' && ingress.intake_state !== 'retired';
const selected = (ingress: Ingress, event: string): boolean => (JSON.parse(ingress.selected_event_types_json) as string[]).includes(event);
const isReceiving = (ingress: Ingress): ingress is Ingress & { enabled_at: number } =>
  supported(ingress) && (ingress.intake_state === 'enabled' || ingress.intake_state === 'degraded') && ingress.enabled_at !== null;

const windowOn = (settings: WebhookDeliveryExpectationSettings, day: number, enabledAt: number, savedAt: number): Window | undefined => {
  if (!settings.weekdays.includes(new Date(day).getUTCDay())) return;
  const date = new Date(day).toISOString().slice(0, 10);
  // One cutoff in a repeated hour, using its later reading. A skipped local
  // time has no cutoff that day, as with a fixed-time cron.
  const cutoff_at = calendarWallClockCandidates(`${date}T${settings.cutoff}`, settings.time_zone).at(-1);
  // Receipt lookup already picks the day in this zone, including clock changes at midnight.
  const starts_at = Math.max(enabledAt, savedAt);
  if (cutoff_at === undefined || cutoff_at < starts_at) return;
  return { day, starts_at, cutoff_at, enabled_at: enabledAt };
};

export const createWebhookDeliveryExpectationStore = (db: Database.Database, now: () => number = Date.now) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS webhook_delivery_expectations (
      ingress_id TEXT PRIMARY KEY REFERENCES webhook_ingresses(ingress_id) ON DELETE CASCADE,
      revision TEXT NOT NULL,
      settings_json TEXT NOT NULL,
      configured_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS webhook_delivery_expectation_windows (
      ingress_id TEXT NOT NULL REFERENCES webhook_delivery_expectations(ingress_id) ON DELETE CASCADE,
      day INTEGER NOT NULL,
      enabled_at INTEGER NOT NULL,
      received_at INTEGER,
      delivery_id TEXT REFERENCES webhook_accepted_deliveries(delivery_id) ON DELETE SET NULL,
      notice_claimed_at INTEGER,
      PRIMARY KEY (ingress_id, day, enabled_at)
    );
    CREATE INDEX IF NOT EXISTS idx_webhook_delivery_expectation_window_day ON webhook_delivery_expectation_windows(day);
    CREATE INDEX IF NOT EXISTS idx_webhook_delivery_expectation_window_receipt
      ON webhook_delivery_expectation_windows(delivery_id) WHERE delivery_id IS NOT NULL;
  `);
  let ingressById: Database.Statement | undefined;
  const findIngress = (id: string): Ingress | undefined => {
    ingressById ??= db.prepare(`SELECT ingress_id, display_name, environment, intake_state, enabled_at, selected_event_types_json
      FROM webhook_ingresses WHERE ingress_id = ?`);
    return ingressById.get(id) as Ingress | undefined;
  };
  const configById = db.prepare('SELECT * FROM webhook_delivery_expectations WHERE ingress_id = ?');
  const all = db.prepare('SELECT ingress_id FROM webhook_delivery_expectations ORDER BY ingress_id');
  const remove = db.prepare('DELETE FROM webhook_delivery_expectations WHERE ingress_id = ?');
  const clearWindows = db.prepare('DELETE FROM webhook_delivery_expectation_windows WHERE ingress_id = ?');
  const save = db.prepare(`INSERT INTO webhook_delivery_expectations VALUES (@ingress_id, @revision, @settings_json, @configured_at)
    ON CONFLICT(ingress_id) DO UPDATE SET revision=excluded.revision, settings_json=excluded.settings_json, configured_at=excluded.configured_at`);
  const observations = db.prepare('SELECT * FROM webhook_delivery_expectation_windows WHERE ingress_id=? AND day=? AND enabled_at=?');
  const retainedReceipt = db.prepare('SELECT delivery_id FROM webhook_accepted_deliveries WHERE ingress_id=? AND delivery_id=?');
  const observe = db.prepare(`INSERT INTO webhook_delivery_expectation_windows(ingress_id,day,enabled_at,received_at,delivery_id) VALUES (?,?,?,?,?)
    ON CONFLICT(ingress_id,day,enabled_at) DO UPDATE SET received_at=excluded.received_at, delivery_id=excluded.delivery_id
    WHERE received_at IS NULL OR excluded.received_at < received_at`);
  const claim = db.prepare(`INSERT INTO webhook_delivery_expectation_windows(ingress_id,day,enabled_at,notice_claimed_at) VALUES (?,?,?,?)
    ON CONFLICT(ingress_id,day,enabled_at) DO UPDATE SET notice_claimed_at=excluded.notice_claimed_at
    WHERE notice_claimed_at IS NULL AND received_at IS NULL`);
  const prune = db.prepare('DELETE FROM webhook_delivery_expectation_windows WHERE day < ?');

  const get = (id: string) => {
    const row = configById.get(id) as Row | undefined;
    if (!row) return;
    const ingress = findIngress(id);
    if (ingress) return { row, ingress, settings: JSON.parse(row.settings_json) as WebhookDeliveryExpectationSettings };
  };
  type Config = NonNullable<ReturnType<typeof get>>;
  const readObservation = (id: string, window: Window) => observations.get(id, window.day, window.enabled_at) as Observation | undefined;
  const nearest = (config: Config, at: number, direction: 1 | -1, eligible: (window: Window) => boolean) => {
    const { row, ingress, settings } = config;
    if (!isReceiving(ingress) || !selected(ingress, settings.event_type)) return;
    const day = localDayAsDateOnly(at, settings.time_zone);
    // One week to find the selected weekday, plus one if DST skips its time.
    for (let offset = 0; offset <= 14; offset++) {
      const window = windowOn(settings, day + offset * direction * DAY_MS, ingress.enabled_at, row.configured_at);
      if (window && eligible(window)) return window;
    }
  };

  const pending = (id: string, at: number) => {
    const config = get(id);
    const window = config && nearest(config, at, -1, candidate => candidate.cutoff_at <= at);
    if (!config || !window) return;
    const observation = readObservation(id, window);
    if (observation?.received_at != null || observation?.notice_claimed_at != null) return;
    const { ingress, row, settings } = config;
    const notice: MissingWebhookDelivery = {
      ingress_id: id, label: ingress.display_name, event_type: settings.event_type,
      time_zone: settings.time_zone, cutoff_at: window.cutoff_at,
      activity_id: `webhook-expectation:${row.revision}:${window.day}`,
    };
    return { notice, window };
  };

  return {
    read(id: string): WebhookDeliveryExpectation | null {
      const config = get(id);
      if (!config) return null;
      const { row, settings, ingress } = config;
      const base = { revision: row.revision, settings };
      if (!isReceiving(ingress)) return { ...base, status: 'paused', pause_reason: 'webhook_unavailable' };
      if (!selected(ingress, settings.event_type)) return { ...base, status: 'paused', pause_reason: 'event_unselected' };
      const at = now();
      const window = nearest(config, at, -1, () => true);
      const next = nearest(config, at, 1, candidate => candidate.cutoff_at > at);
      const schedule = { ...base, ...(next ? { next_cutoff_at: next.cutoff_at } : {}) };
      if (!window) return { ...schedule, status: 'waiting' };
      const outcome = readObservation(id, window);
      if (outcome?.received_at == null) return { ...schedule, cutoff_at: window.cutoff_at, status: at < window.cutoff_at ? 'waiting' : 'missing' };
      const receipt = { received_at: outcome.received_at,
        ...(outcome.delivery_id && retainedReceipt.get(id, outcome.delivery_id) ? { delivery_id: outcome.delivery_id } : {}) };
      return { ...schedule, cutoff_at: window.cutoff_at, receipt, status: receipt.received_at <= window.cutoff_at ? 'received' : 'received_late' };
    },
    set: db.transaction((args: Omit<WebhookDeliveryExpectationSetRequest, 'settings'> & { settings: unknown }): void => {
      const ingress = findIngress(args.ingress_id);
      if (!ingress || !supported(ingress)) throw new RpcError('not_found', 'Open a live or custom webhook to set a delivery expectation.', 404);
      const current = configById.get(args.ingress_id) as Row | undefined;
      const settings = args.settings === null ? null : JSON.stringify(settingsOf(args.settings, ingress));
      if ((current?.settings_json ?? null) === settings) return;
      if ((current?.revision ?? null) !== args.expected_revision)
        throw new RpcError('resource_changed', 'The delivery expectation changed. Refresh the webhook to review it.', 409);
      clearWindows.run(args.ingress_id);
      if (settings === null) remove.run(args.ingress_id);
      else save.run({ ingress_id: args.ingress_id, revision: randomUUID(), settings_json: settings, configured_at: now() });
    }).immediate,
    /** Called inside the acceptance transaction, for newly inserted logical events. */
    observeReceipt(id: string, delivery: string, receivedAt: number, types: readonly string[]): void {
      const config = types.length ? get(id) : undefined;
      if (!config || !isReceiving(config.ingress) || !types.includes(config.settings.event_type)
        || !selected(config.ingress, config.settings.event_type)) return;
      const day = localDayAsDateOnly(receivedAt, config.settings.time_zone);
      const window = windowOn(config.settings, day, config.ingress.enabled_at, config.row.configured_at);
      if (window && receivedAt >= window.starts_at) observe.run(id, day, window.enabled_at, receivedAt, delivery);
    },
    pending(): MissingWebhookDelivery[] {
      const at = now();
      prune.run(at - 16 * DAY_MS);
      return (all.all() as Array<{ ingress_id: string }>).flatMap(row => {
        const value = pending(row.ingress_id, at);
        return value ? [value.notice] : [];
      });
    },
    claim: db.transaction((notice: MissingWebhookDelivery): boolean => {
      const at = now(), current = pending(notice.ingress_id, at);
      return !!current && current.notice.activity_id === notice.activity_id
        && claim.run(notice.ingress_id, current.window.day, current.window.enabled_at, at).changes === 1;
    }).immediate,
  };
};

export type WebhookDeliveryExpectationStore = ReturnType<typeof createWebhookDeliveryExpectationStore>;
