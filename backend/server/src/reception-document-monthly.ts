import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DOCUMENT_CHECKLIST_ITEM_MAX, DOCUMENT_INTAKE_ITEM, DOCUMENT_INTAKE_OWNER,
  RpcError, isRecordsRowIncarnation, localDayAsDateOnly,
  type DocumentChecklistSelection, type DocumentUploadTarget, type MonthlyDocumentChange,
  type MonthlyDocumentChangeResult, type MonthlyDocumentCycle, type MonthlyDocumentRead,
  type MonthlyDocumentSettings, type MonthlyDocumentTemplate, type MonthlyDocumentView,
} from '@recued/contracts';
import { commitLocalTransaction } from './local-transaction.js';
import type { RecordsStore } from './records/store.js';

interface SeriesRow {
  source_incarnation: string;
  source_id: string;
  revision: number;
  settings_json: string;
}
interface SavedSettings extends MonthlyDocumentSettings {
  client_name: string;
  client_email: string;
}
interface CycleRow {
  series_id: string;
  period: string;
  request_id: string;
  request_incarnation: string;
  details_json: string;
}
interface PublishedDetails {
  items: DocumentChecklistSelection[];
  client_name: string;
  client_email: string;
  prepare_on: string;
}
export interface MonthlyDocumentDraft {
  period: string;
  client_name: string;
  client_email: string;
  labels: string[];
}
export interface PublishedMonthlyDocument {
  request: DocumentUploadTarget;
  items: DocumentChecklistSelection[];
  endpoint_id: string;
  share_url_once: string;
}

const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (): never => { throw new RpcError('document_request_changed', 'This monthly request changed. Refresh and review it again.', 409); };
const missing = (): never => { throw new RpcError('not_found', 'This monthly request is unavailable.', 404); };
const dateOnly = (at: number): string => new Date(at).toISOString().slice(0, 10);
const periodOf = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u.test(value) || value.startsWith('9999')) {
    return bad('Choose a valid reporting month.');
  }
  return value;
};
const targetOf = (target: DocumentUploadTarget): DocumentUploadTarget => {
  if (!target || typeof target.id !== 'string' || !target.id || target.id.length > 256
    || !isRecordsRowIncarnation(target.incarnation)) return bad('Open a document request.');
  return target;
};
const revisionOf = (...values: unknown[]): string => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const sourceOf = (series: SeriesRow): DocumentUploadTarget => ({ id: series.source_id, incarnation: series.source_incarnation });
const prepareOn = (period: string, day: number): string => {
  const date = new Date(period + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 2, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return dateOnly(date.getTime());
};

export const createMonthlyDocumentRequests = (deps: {
  db: Database.Database;
  records: Pick<RecordsStore, 'getNamespaceState' | 'reviewSnapshot' | 'ownerSearch'>;
  now(): number;
  timeZone?: () => string;
  inspect(request: DocumentUploadTarget, items: DocumentChecklistSelection[]): Pick<MonthlyDocumentCycle, 'state' | 'items' | 'link_expires_at'>;
}) => {
  const { db, records } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_document_monthly_series (
      source_incarnation TEXT PRIMARY KEY, source_id TEXT NOT NULL, client_key TEXT NOT NULL UNIQUE,
      revision INTEGER NOT NULL, settings_json TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS reception_document_monthly_cycles (
      series_id TEXT NOT NULL, period TEXT NOT NULL, request_id TEXT NOT NULL, request_incarnation TEXT NOT NULL UNIQUE,
      details_json TEXT NOT NULL, PRIMARY KEY(series_id, period)
    ) WITHOUT ROWID;
  `);
  const seriesById = db.prepare<[string], SeriesRow>('SELECT * FROM reception_document_monthly_series WHERE source_incarnation=?');
  const cycleByRequest = db.prepare<[string, string], CycleRow>(
    'SELECT * FROM reception_document_monthly_cycles WHERE request_incarnation=? AND request_id=?');
  const cycleByPeriod = db.prepare<[string, string], CycleRow>('SELECT * FROM reception_document_monthly_cycles WHERE series_id=? AND period=?');
  const pageOfSeries = db.prepare<[string], SeriesRow>(`
    SELECT * FROM reception_document_monthly_series WHERE source_incarnation>?
    ORDER BY source_incarnation LIMIT 51
  `);
  const seriesByClient = db.prepare<[string], SeriesRow>('SELECT * FROM reception_document_monthly_series WHERE client_key=?');
  const saveSeries = db.prepare(`
    INSERT INTO reception_document_monthly_series(source_incarnation,source_id,client_key,revision,settings_json) VALUES(?,?,?,1,?)
    ON CONFLICT(source_incarnation) DO UPDATE SET revision=revision+1, client_key=excluded.client_key, settings_json=excluded.settings_json
  `);
  const saveCycle = db.prepare('INSERT INTO reception_document_monthly_cycles VALUES(?,?,?,?,?)');
  const today = () => dateOnly(localDayAsDateOnly(deps.now(), deps.timeZone?.()));
  const defaultPeriod = () => {
    const day = new Date(today().slice(0, 7) + '-01T00:00:00Z');
    day.setUTCDate(0);
    return dateOnly(day.getTime()).slice(0, 7);
  };
  const assertReady = () => {
    if (records.getNamespaceState(DOCUMENT_INTAKE_OWNER)?.state !== 'ready') {
      throw new RpcError('not_configured', 'Client Document Intake is unavailable.', 503);
    }
  };
  const settingsOf = (series: SeriesRow): SavedSettings => JSON.parse(series.settings_json) as SavedSettings;
  const seriesFor = (id: string): SeriesRow => {
    if (!isRecordsRowIncarnation(id)) return bad('Choose a monthly request.');
    return seriesById.get(id) ?? missing();
  };
  const source = (raw: DocumentUploadTarget) => {
    const target = targetOf(raw);
    const cycle = cycleByRequest.get(target.incarnation, target.id);
    const series = seriesById.get(cycle?.series_id ?? target.incarnation);
    const anchor = series ? sourceOf(series) : target;
    if (!cycle && anchor.id !== target.id) return missing();
    const snapshot = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, 'request', anchor.id);
    const record = snapshot?.incarnation === anchor.incarnation ? snapshot.record : undefined;
    const stored = series && settingsOf(series);
    if (!stored && (typeof record?.client_name !== 'string' || !record.client_name.trim())) return missing();
    const client_name = typeof record?.client_name === 'string' && record.client_name.trim() ? record.client_name : stored!.client_name;
    const client_email = typeof record?.client_email === 'string' ? record.client_email : stored?.client_email ?? '';
    return { target: anchor, record, stored, client_name, client_email, revision: revisionOf(anchor, record?._record.revision ?? null, series?.revision ?? 0) };
  };

  const labelsFor = (id: string, cursor?: string, label?: string) => records.ownerSearch({
    owner: DOCUMENT_INTAKE_OWNER, entity: DOCUMENT_INTAKE_ITEM,
    filters: { request_ref: 'request/' + id, ...(label === undefined ? {} : { label }) }, sort: '_record.created_at',
    limit: label === undefined ? 50 : 1, ...(cursor ? { cursor } : {}),
  });
  const template = (target: DocumentUploadTarget, cursor?: string): MonthlyDocumentTemplate => {
    if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 4096)) return bad('Choose a checklist page.');
    const definition = source(target);
    const page = definition.record ? labelsFor(definition.target.id, cursor) : undefined;
    const labels = page?.records.flatMap(item => typeof item.label === 'string' && item.label.trim() ? [item.label] : [])
      ?? definition.stored?.labels ?? [];
    const stored = definition.stored;
    return { kind: 'template', target: definition.target, revision: definition.revision,
      client_name: definition.client_name, default_period: defaultPeriod(), labels,
      ...(page?.next_cursor ? { next_cursor: page.next_cursor } : {}),
      ...(stored ? { settings: { enabled: stored.enabled, first_period: stored.first_period, prepare_day: stored.prepare_day, labels: stored.labels } } : {}) };
  };

  const publishedView = (row: CycleRow, series: SeriesRow): MonthlyDocumentCycle => {
    const details = JSON.parse(row.details_json) as PublishedDetails;
    const request = { id: row.request_id, incarnation: row.request_incarnation };
    return { series_id: row.series_id, source: sourceOf(series), period: row.period, request,
      client_name: details.client_name, client_email: details.client_email,
      prepare_on: details.prepare_on, ...deps.inspect(request, details.items) };
  };
  const projectCycle = (series: SeriesRow, period: string, day: string): MonthlyDocumentCycle => {
    const prior = cycleByPeriod.get(series.source_incarnation, period);
    if (prior) return publishedView(prior, series);
    const settings = settingsOf(series);
    const prepare_on = prepareOn(period < settings.first_period ? settings.first_period : period, settings.prepare_day);
    const state = period < settings.first_period ? 'before_start' : !settings.enabled ? 'paused' : day < prepare_on ? 'scheduled' : 'review';
    return { series_id: series.source_incarnation, source: sourceOf(series), period,
      client_name: settings.client_name, client_email: settings.client_email, state, prepare_on,
      ...(state === 'review' ? { revision: revisionOf(series.source_incarnation, series.revision, period, prepare_on) } : {}),
      items: settings.labels.map(label => ({ label, state: 'needed' })) };
  };

  const save = db.transaction((change: Extract<MonthlyDocumentChange, { action: 'save' }>): MonthlyDocumentChangeResult => {
    assertReady();
    const current = source(change.target);
    if (current.revision !== change.revision) return changed();
    const settings = change.settings;
    if (!settings || typeof settings.enabled !== 'boolean' || !Number.isInteger(settings.prepare_day)
      || settings.prepare_day < 1 || settings.prepare_day > 31 || !Array.isArray(settings.labels)
      || !settings.labels.length || settings.labels.length > DOCUMENT_CHECKLIST_ITEM_MAX
      || settings.labels.some(label => typeof label !== 'string' || !label.trim())
      || new Set(settings.labels).size !== settings.labels.length) return bad(`Choose a monthly day and 1 to ${DOCUMENT_CHECKLIST_ITEM_MAX} checklist items.`);
    const first_period = periodOf(settings.first_period);
    for (const label of settings.labels) {
      const existing = current.stored?.labels.includes(label);
      if (current.record && (settings.enabled || !existing)
        ? !labelsFor(current.target.id, undefined, label).records.length : !existing) {
        return changed();
      }
    }
    const saved: SavedSettings = { enabled: settings.enabled, prepare_day: settings.prepare_day, first_period, labels: settings.labels,
      client_name: current.client_name, client_email: current.client_email };
    const clientKey = revisionOf(saved.client_name.trim().toLowerCase(), saved.client_email.trim().toLowerCase());
    const other = seriesByClient.get(clientKey);
    if (other && other.source_incarnation !== current.target.incarnation) {
      throw new RpcError('document_request_changed', 'This client already has a schedule. Open Monthly requests to edit it.', 409);
    }
    saveSeries.run(current.target.incarnation, current.target.id, clientKey, JSON.stringify(saved));
    const period = defaultPeriod();
    return { kind: 'saved', period: first_period > period ? first_period : period };
  });

  return {
    periodForRequest: (target: DocumentUploadTarget): string | undefined => cycleByRequest.get(target.incarnation, target.id)?.period,
    read(input: MonthlyDocumentRead): MonthlyDocumentView {
      assertReady();
      if (input?.kind === 'template') return template(input.target, input.cursor);
      if (input?.kind === 'cycle') return { kind: 'cycle', cycle: projectCycle(seriesFor(input.series_id), periodOf(input.period), today()) };
      if (input?.kind !== 'board' || input.after !== undefined && !isRecordsRowIncarnation(input.after)) return bad('Choose a monthly request page.');
      const period = periodOf(input.period ?? defaultPeriod());
      const series = pageOfSeries.all(input.after ?? '');
      const day = today();
      return { kind: 'board', period, cycles: series.slice(0, 50).map(row => projectCycle(row, period, day)),
        ...(series.length > 50 ? { next: series[49]!.source_incarnation } : {}) };
    },
    save: (input: Extract<MonthlyDocumentChange, { action: 'save' }>): MonthlyDocumentChangeResult => save.immediate(input),
    publish(input: Extract<MonthlyDocumentChange, { action: 'publish' }>,
      create: (draft: MonthlyDocumentDraft) => PublishedMonthlyDocument): { result: MonthlyDocumentChangeResult; endpoint_id?: string } {
      return commitLocalTransaction(db, () => {
        assertReady();
        const series = seriesFor(input.series_id);
        const period = periodOf(input.period);
        const preview = projectCycle(series, period, today());
        if (preview.request) return { result: { kind: 'published', cycle: preview } };
        if (preview.state !== 'review' || preview.revision !== input.revision) return changed();
        const { client_name, client_email, labels } = settingsOf(series);
        const published = create({ period, client_name, client_email, labels });
        const { id, incarnation } = published.request;
        const details: PublishedDetails = { items: published.items, client_name, client_email, prepare_on: preview.prepare_on };
        saveCycle.run(series.source_incarnation, period, id, incarnation, JSON.stringify(details));
        return { endpoint_id: published.endpoint_id, result: { kind: 'published',
          cycle: publishedView(cycleByPeriod.get(series.source_incarnation, period)!, series), share_url_once: published.share_url_once } };
      });
    },
  };
};
