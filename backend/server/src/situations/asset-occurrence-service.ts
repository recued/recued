import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  asCurrencyCode, assetDateAt, assetIntervalAnchor, assetOdometerValue, assetServiceDueReason, ASSET_SERVICE_CORRECTION_SOURCE_PREFIX, ASSET_SERVICE_VISIT_SOURCE_PREFIX,
  calendarDayMs, COMMITMENT_STATEMENT_MAX, evaluateAssetRuleClock, isAssetDate, isAssetOdometer, YOURS_SERVICE_COST_MAX_MINOR_DIGITS,
  type Asset, type AssetOdometer, type AssetRule, type AssetRuleClock, type Commitment,
  type YoursAssetServiceCorrection, type YoursAssetServiceCorrectionInput, type YoursAssetServiceCorrectionReview, type YoursAssetServiceCost,
  type YoursAssetServiceLog, type YoursAssetServiceVisit, type YoursServiceAppointmentChange, type YoursServiceAppointmentChoices,
  type YoursServiceDue, type YoursSnapshot,
} from '@recued/contracts';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { createAssetOccurrenceStore, type AssetOccurrence } from '../storage/asset-occurrence-store.js';
import { createAssetServiceVisitStore } from '../storage/asset-service-visit-store.js';
import { createWorkEntityEdgeStore, ensureWorkEntityEdgeSchema } from '../storage/work-entity-edge-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { handleWorkEntityCommitmentClose } from '../work-entity-crud-handler.js';
import { classifyCommitmentDueStatus } from '../work-entity-due-status-sweep.js';
import type { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { assetIntervalCycle, assetOccurrenceClock, closedRoundIsBack, objectiveCycleNumber, planAssetRule } from './asset-interval-cycle.js';
import { createAssetClockStore } from '../storage/asset-clock-store.js';
import { assetClockRows, assetPlaceLabels, assetRenewal, assetRuleReadings, assetRuleTimings, replacedTaskOutcome, isTravelDocument } from './asset-rule-timing.js';
import { readServiceAppointmentRef, type createServiceAppointmentCalendar } from '../collections/calendar/service-appointments.js';

const occurrenceId = (asset: string, rule: string, cycle: string): string =>
  `occurrence-${createHash('sha256').update(JSON.stringify([asset, rule, cycle])).digest('hex')}`;
const live = (asset: Asset | null): asset is Asset & { status: 'active' | 'lent' } => asset !== null && asset.deleted_at == null && ['active', 'lent'].includes(asset.status);
const SERVICE_DATE = 'last_serviced_on';
const SERVICE_DATE_PATH = `dates.${SERVICE_DATE}`;
const serviceRules = (asset: Asset) => asset.rules.filter(rule =>
  rule.enabled && rule.when.kind === 'interval' && rule.when.field === SERVICE_DATE);
const serviceOdometer = (value: unknown): AssetOdometer => {
  if (!isAssetOdometer(value)) throw new Error('Enter the actual service odometer in miles or kilometers.');
  return { value: value.value, unit: value.unit };
};

const serviceMileageRules = (rules: AssetRule[], on: string, odometer: AssetOdometer | null): AssetRule[] =>
  rules.map(rule => {
    if (rule.when.kind !== 'interval' || !rule.when.mileage) return rule;
    const { last_service: _prior, ...interval } = rule.when.mileage;
    const value = odometer ? assetOdometerValue(odometer, interval.unit) : undefined;
    if (value !== undefined && value + interval.every > Number.MAX_SAFE_INTEGER)
      throw new Error('The next mileage target is out of range.');
    const mileage = { ...interval, ...(value !== undefined ? { last_service: { on, value } } : {}) };
    return { ...rule, when: { ...rule.when, mileage } };
  });

const serviceCost = (cost: YoursAssetServiceCost): YoursAssetServiceCost => {
  const currency = asCurrencyCode(cost?.currency), amount_minor = cost?.amount_minor;
  if (!currency || typeof amount_minor !== 'string' || amount_minor.length > YOURS_SERVICE_COST_MAX_MINOR_DIGITS
    || !/^(0|[1-9]\d*)$/u.test(amount_minor)) throw new Error('Enter a non-negative service cost and its three-letter currency code.');
  return { amount_minor, currency };
};
/** A long rule title and asset name are shortened to the commitment's limit
 * rather than failing the clock: a statement the store refuses stops nothing else. */
const statementFor = (rule: AssetRule, asset: Asset, clock: AssetRuleClock): string => {
  const reason = assetServiceDueReason(clock.mileage);
  const text = clock.question ? `Last done date needed: ${rule.title} · ${asset.name}`
    : `${rule.title} · ${asset.name}${reason ? ` · ${reason}` : ''}`;
  return text.length <= COMMITMENT_STATEMENT_MAX ? text : `${text.slice(0, COMMITMENT_STATEMENT_MAX - 1)}…`;
};
export interface AssetOccurrenceServiceDeps {
  db: Database.Database;
  work: WorkEntityStore;
  dispatchers: ReturnType<typeof createWorkEntityDispatchers>;
  timeZone: () => string;
  now?: () => number;
  isVaultUnlocked?: () => boolean;
  serviceCalendar?: ReturnType<typeof createServiceAppointmentCalendar>;
  withdraw?: (occurrence_id: string) => Promise<void>;
  /** Idempotent downstream rule-event sink, keyed by occurrence id. */
  emitRule?: (input: { occurrence: AssetOccurrence; asset: Asset; rule: AssetRule; clock: AssetRuleClock }) => Promise<void>;
  outcome?: (input: { occurrence: AssetOccurrence; commitment: Commitment; asset: Asset; rule?: AssetRule }) => void | Promise<void>;
  /** A cycle ended with no task close to report, once per cycle: a notice, which has
   * no task, when its day has passed, its clock has left it, or its asset or rule is
   * gone; and a task whose asset is gone, since a close is processed only while the
   * asset is live. */
  cycleEnded?: (occurrence: AssetOccurrence) => void | Promise<void>;
  log?(error: unknown): void;
}
export interface AssetOccurrenceService {
  replaceCancelledTask(asset: Asset, rule: AssetRule, clock: AssetRuleClock, expected: string): Promise<void>;
  reconcileAsset(asset_id: string): Promise<void>;
  /** 2026-12-24 (D-343 §10.62) — the clocks of the thing a closed commitment stands for, if it stands for one (an occasion's
   *  id names no asset, so its reminders are left alone). */
  reconcileClosed(commitment_id: string): Promise<void>;
  retireAsset(asset_id: string): Promise<void>;
  tick(): Promise<void>;
  /** Owner action, using its original durable answer time on recovery. A renewal
   *  (`assetRenewal`) is left open: its new date closes it, through `recordRenewal`. */
  completeOccurrence(input: { occurrence_id: string; answered_at: number; owner_action?: boolean }): Promise<void>;
  confirmCompletion(input: { occurrence_id: string; on: string; reading?: { value: number; unit: string } }): Promise<void>;
  /** Confirmed evidence records its REAL date, including after strict lapse. */
  recordLastDone(input: { asset_id: string; rule_id: string; on: string; evidence_ref: string; confirmed: boolean }): Promise<void>;
  recordRenewal(input: { asset_id: string; rule_id: string; on: string; evidence_ref: string; confirmed: boolean }): Promise<void>;
  serviceVisits(asset: Asset, offset: number, canAttachReceipt: boolean, visitId?: string): YoursSnapshot['asset_service_visits'];
  serviceAppointmentChoices(query: string): YoursServiceAppointmentChoices;
  setServiceAppointment(input: YoursServiceAppointmentChange): void;
  reviewServiceCorrection(input: YoursAssetServiceCorrectionInput): YoursAssetServiceCorrectionReview;
  correctServiceVisit(input: YoursAssetServiceCorrection): Promise<void>;
  logServiceVisit(input: YoursAssetServiceLog, retainReceipt?: (
    selection: NonNullable<YoursAssetServiceLog['receipt']>,
  ) => NonNullable<YoursAssetServiceVisit['receipt']>): Promise<{ advanced: boolean }>;
}

export const createAssetOccurrenceService = (deps: AssetOccurrenceServiceDeps): AssetOccurrenceService => {
  const now = deps.now ?? Date.now;
  const rows = createAssetOccurrenceStore(deps.db);
  const visits = createAssetServiceVisitStore(deps.db);
  const clockIndex = createAssetClockStore(deps.db);
  ensureWorkEntityEdgeSchema(deps.db);
  const edges = createWorkEntityEdgeStore(deps.db);
  const resolver = createWorkEntityResolver(deps.work);
  const running = new Map<string, Promise<void>>();
  const identity = (asset: string, rule: AssetRule, cycle: string): string => {
    const base = occurrenceId(asset, rule.id, cycle); const old = rows.get(base);
    const action = rule.reaction.occurrence === 'action';
    const id = old && Boolean(old.commitment_id) !== action ? `${base}-${action ? 'action' : 'notice'}` : base;
    return action && (id === base ? old : rows.get(id))?.replaced ? rows.currentAction(asset, rule.id, cycle) ?? id : id;
  };
  const log = deps.log ?? (error => console.warn('[asset-occurrences] an asset’s clocks will retry', error));
  const serviceClass = (asset: Asset) => asset.class_id === 'vehicle' || asset.class_id === 'boiler';
  const canCorrectService = (asset: Asset) => {
    if (asset.deleted_at != null || asset.sync_state !== 'live') return false;
    const source = deps.work.getSource(asset.source_id);
    return source?.source_kind === 'builtin' && source.write_capable;
  };
  const canLogService = (asset: Asset) => live(asset) && serviceClass(asset) && canCorrectService(asset);
  const serviceClock = (asset: Asset, rule: AssetRule, occurrences: AssetOccurrence[], at: number, timeZone: string) => {
    const cycle = assetIntervalCycle({ asset, rule, occurrences, readCommitment: deps.work.readCommitment, now: at, timeZone });
    return evaluateAssetRuleClock(asset, rule, { now: at, timeZone, readings: assetRuleReadings(deps.work, asset.id, rule), ...(cycle ? { cycle } : {}) });
  };
  const correctionInput = (input: YoursAssetServiceCorrectionInput): YoursAssetServiceCorrectionInput => {
    if (!input || typeof input.asset_id !== 'string' || !input.asset_id.trim() || typeof input.visit_id !== 'string'
      || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(input.visit_id)
      || typeof input.request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(input.request_id)
      || !Number.isSafeInteger(input.expected_revision) || input.expected_revision < 1) throw new Error('Choose a saved service visit to correct.');
    const work_performed = typeof input.work_performed === 'string' ? input.work_performed.trim() : '';
    if (!work_performed || work_performed.length > 2000) throw new Error('Describe the work performed in 2,000 characters or fewer.');
    const { asset_id, visit_id, request_id, expected_revision, serviced_on, cost, odometer } = input;
    return { asset_id, visit_id, request_id, expected_revision, serviced_on, work_performed,
      ...(cost !== undefined ? { cost: cost === null ? null : serviceCost(cost) } : {}),
      ...(odometer !== undefined ? { odometer: odometer === null ? null : serviceOdometer(odometer) } : {}) };
  };
  const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const appointmentSlot = (asset: Asset, rule: AssetRule, clock: AssetRuleClock) => {
    const anchor = asset.field_sources[SERVICE_DATE_PATH];
    const cycle = digest([asset.id, asset.created_at, rule.id, clock.cycle, anchor?.ref, anchor?.at]);
    const saved = visits.appointment(asset.id, rule.id, cycle);
    return { cycle, saved, revision: digest([cycle, clock.due_on, saved?.revision]) };
  };
  const planServiceCorrection = (input: YoursAssetServiceCorrectionInput) => {
    const { asset_id, visit_id, serviced_on } = input;
    const at = now(), timeZone = deps.timeZone();
    if (!isAssetDate(serviced_on) || serviced_on > assetDateAt(at, timeZone)) throw new Error('Choose the actual service date, today or earlier.');
    const asset = deps.work.readAsset(asset_id);
    const visit = visits.get(asset_id, visit_id);
    if (!asset || !canCorrectService(asset) || !visit) throw new Error('This service visit is unavailable.');
    if (visit.revision !== input.expected_revision) throw new Error('The service visit changed. Refresh its history and try again.');
    const dateChanged = serviced_on !== visit.serviced_on;
    const cost = input.cost === undefined ? visit.cost : input.cost;
    const costChanged = cost?.amount_minor !== visit.cost?.amount_minor || cost?.currency !== visit.cost?.currency;
    const odometer = input.odometer === undefined ? visit.odometer : input.odometer;
    const odometerChanged = odometer?.value !== visit.odometer?.value || odometer?.unit !== visit.odometer?.unit;
    if (odometer && asset.class_id !== 'vehicle') throw new Error('Odometer readings belong to vehicles.');
    if (!dateChanged && input.work_performed === visit.work_performed && !costChanged && !odometerChanged) {
      throw new Error('Change the service date, work performed, cost, or odometer.');
    }

    const previous = asset.field_sources[SERVICE_DATE_PATH];
    const currentDate = asset.dates[SERVICE_DATE];
    const previousRef = previous?.kind === 'owner' ? previous.ref : '';
    const fromCorrection = previousRef.startsWith(ASSET_SERVICE_CORRECTION_SOURCE_PREFIX);
    const anchorId = fromCorrection
      ? visits.correction(asset_id, previousRef.slice(ASSET_SERVICE_CORRECTION_SOURCE_PREFIX.length).split('|')[0]!)?.anchor_visit_id
      : previousRef.startsWith(ASSET_SERVICE_VISIT_SOURCE_PREFIX) ? previousRef.slice(ASSET_SERVICE_VISIT_SOURCE_PREFIX.length).split('|')[0] : undefined;
    const currentVisit = anchorId ? visits.get(asset_id, anchorId) : undefined;
    // An independently entered service date belongs to its own evidence.
    let anchor: { id: string; serviced_on: string } | null = null;
    if (dateChanged && currentDate && currentVisit?.serviced_on === currentDate && (currentVisit.id === visit_id || serviced_on > currentDate)) {
      const other = visits.latestOther(asset_id, visit_id);
      const latest = other && other.serviced_on > serviced_on ? other : { id: visit_id, serviced_on };
      if (latest.id !== currentVisit.id || latest.serviced_on !== currentDate) anchor = latest;
    }
    if (!anchor && odometerChanged && currentVisit?.id === visit_id && currentVisit.serviced_on === currentDate)
      anchor = { id: visit_id, serviced_on };
    const clockChanged = anchor !== null && anchor.serviced_on !== currentDate;
    // Moving ownership between visits on the same date keeps the same clock.
    const clockRevision = clockChanged ? digest(['service.correct', input.request_id]) : previousRef.split('|')[1] ?? '';
    const sourceRef = `${ASSET_SERVICE_CORRECTION_SOURCE_PREFIX}${input.request_id}|${clockRevision}`;
    const rules = serviceRules(asset);
    const dueDates: YoursAssetServiceCorrectionReview['due_dates'] = [];
    const mileageTargets: NonNullable<YoursAssetServiceCorrectionReview['mileage_targets']> = [];
    let nextRules: AssetRule[] | undefined;
    if (anchor) {
      const anchorOdometer = anchor.id === visit_id ? odometer : visits.get(asset_id, anchor.id)?.odometer ?? null;
      if (asset.rules.some(rule => rule.when.kind === 'interval' && rule.when.mileage)) {
        nextRules = serviceMileageRules(asset.rules, anchor.serviced_on, anchorOdometer);
      }
      const occurrences = rows.byAsset(asset_id);
      const next: Asset = { ...asset, rules: nextRules ?? asset.rules, dates: { ...asset.dates, [SERVICE_DATE]: anchor.serviced_on },
        field_sources: { ...asset.field_sources, [SERVICE_DATE_PATH]: { kind: 'owner', ref: sourceRef, at } } };
      for (const rule of rules) {
        const before = serviceClock(asset, rule, occurrences, at, timeZone);
        const after = serviceClock(next, next.rules.find(item => item.id === rule.id)!, occurrences, at, timeZone);
        if (before.due_on !== after.due_on)
          dueDates.push({ rule_id: rule.id, title: rule.title, before: before.due_on, after: after.due_on });
        if (after.mileage && before.mileage?.target !== after.mileage.target)
          mileageTargets.push({ rule_id: rule.id, title: rule.title, unit: after.mileage.unit,
            before: before.mileage?.target ?? null, after: after.mileage.target });
      }
    }
    const revision = digest([input, asset.source_id, asset.status, currentDate, previous, rules, anchor, timeZone, dueDates,
      ...(nextRules ? [nextRules, mileageTargets] : [])]);
    return { asset, visit, anchor, sourceRef, dateChanged, nextRules, review: { revision, due_dates: dueDates,
      ...(mileageTargets.length ? { mileage_targets: mileageTargets } : {}),
      ...(costChanged ? { cost_change: { before: visit.cost, after: cost } } : {}) } };
  };
  let ticking = false;
  const close = async (row: AssetOccurrence, to: 'fulfilled' | 'cancelled'): Promise<void> => {
    if (!row.commitment_id) { await deps.withdraw?.(row.id); return; }
    const commitment = deps.work.readCommitment(row.commitment_id);
    if (commitment?.lifecycle_state === 'pending') await handleWorkEntityCommitmentClose({ store: deps.work, resolver, dispatchers: deps.dispatchers }, { id: commitment.id }, to);
    await deps.withdraw?.(row.id);
  };
  // `close_processed_at` records the end as it does a processed close. An end waits
  // for its start: a rule event not yet published would follow it. A task's end comes
  // after `close` has settled the task.
  const endCycle = async (row: AssetOccurrence): Promise<void> => {
    if (row.close_processed_at !== null || !deps.cycleEnded || rows.undelivered(row.id)) return;
    await deps.cycleEnded(row); rows.markCloseProcessed(row.id, now());
  };
  // The clock of a disabled rule stands for no cycle, so turning the rule off ends it too.
  const noticeOver = (row: AssetOccurrence, asset: Asset): boolean => {
    const rule = asset.rules.find(item => item.id === row.rule_id);
    if (!rule || rule.reaction.occurrence !== 'notice') return true;
    const clock = assetOccurrenceClock({ asset, rule, row, now: now(), timeZone: deps.timeZone(),
      ...(rule.when.kind === 'objective' ? { readings: deps.work.assetReadingHistory(asset.id, rule.when.field) } : {}) });
    return !clock || clock.due_on !== null && clock.due_on < assetDateAt(now(), deps.timeZone());
  };
  const link = (row: AssetOccurrence, at: number): void => {
    if (!row.commitment_id) return;
    edges.reconcileRecordEdges({ source_id: 'recued.commitment', source_record_id: row.commitment_id,
      owner_kind: 'commitment', owner_local_id: row.commitment_id,
      desired: [{ local_field: 'asset', target_kind: 'asset', target_local_id: row.asset_id,
        target_scoped_key: `work:asset:local:${row.asset_id}` }] }, at);
  };
  const materialize = (asset: Asset, rule: AssetRule, clock: AssetRuleClock, at: number, trigger_kind: AssetOccurrence['trigger_kind'] = 'rule',
    replacing?: AssetOccurrence): AssetOccurrence => {
    const id = replacing ? `occurrence-${randomUUID()}` : identity(asset.id, rule, clock.cycle);
    const existing = rows.get(id);
    if (existing) { link(existing, at); if (rule.reaction.emit) rows.queueRuleEvent(existing.id, at); return existing; }
    let created: Commitment | undefined;
    const row = deps.db.transaction(() => {
      if (replacing) rows.archiveCancelledAction(replacing.id);
      let commitment_id: string | null = null;
      if (rule.reaction.occurrence === 'action') {
        const result = deps.work.ensureCommitment({ id: `commitment-${id}`, source_id: 'recued.commitment', direction: 'outbound',
          statement: statementFor(rule, asset, clock),
          derivation: 'rule_emitted', expiry_policy: rule.expiry_policy,
          ...(clock.due_on ? { promised_for_at: calendarDayMs(clock.due_on)! } : {}),
          ...(asset.holder_contact ? { counterparty_contact_id: asset.holder_contact } : {}),
          source_extension_blob: { occurrence_id: id },
        }, at);
        commitment_id = result.commitment.id;
        if (result.created) created = result.commitment;
      }
      const saved = rows.ensure({ id, asset_id: asset.id, rule_id: rule.id, cycle: clock.cycle,
        commitment_id, question: clock.question, trigger_kind, created_at: at });
      link(saved, at);
      if (rule.reaction.emit) rows.queueRuleEvent(id, at);
      // Replacing a task for an existing cycle must not replay its event.
      if (replacing) { rows.queueRuleEvent(id, at); rows.acknowledgeRuleEvent(id); }
      return saved;
    })();
    if (created) deps.dispatchers.ruleCommitmentWritten(created);
    return row;
  };
  const processClose = (row: AssetOccurrence, asset: Asset, rule?: AssetRule): Asset => {
    if (!row.commitment_id || row.close_processed_at !== null) return asset;
    const commitment = deps.work.readCommitment(row.commitment_id);
    if (!commitment || commitment.lifecycle_state === 'pending') return asset;
    return deps.db.transaction(() => {
      let next: Asset = asset;
      // A recipe, an MCP client or another non-owner close fulfilled it without
      // saying when. Keep the last-done fact and ask the owner for the actual date
      // or reading before the clock advances.
      if (commitment.lifecycle_state === 'fulfilled' && rule && !row.question && rows.completion(row.id) === null
        && (rule.when.kind === 'interval' || (rule.when.kind === 'objective' && rule.when.mode === 'usage' && rule.when.every))) {
        rows.recordCompletion(row.id, commitment.lifecycle_changed_at, null, false, false);
      }
      if (commitment.lifecycle_state === 'fulfilled' && rule && !row.question && rows.completion(row.id)?.known !== false
        && rows.completion(row.id)?.owner_action === true) {
        const completion = rows.completion(row.id);
        const answeredAt = completion?.answered_at ?? commitment.lifecycle_changed_at;
        const when = rule.when;
        if (when.kind === 'interval' && !when.mileage) {
          const on = completion?.confirmed_on ?? assetDateAt(answeredAt, deps.timeZone());
          // Preserve a more recent confirmed last-done (late evidence may have
          // already advanced it). The owner's tap authorizes this fact update.
          if (!asset.dates[when.field] || asset.dates[when.field]! < on) next = deps.work.writeAsset({ id: asset.id,
            source_id: asset.source_id, source: { kind: 'owner', ref: `completion:${commitment.id}` }, dates: { [when.field]: on } }, now());
        } else if (when.kind === 'objective' && when.mode === 'usage' && when.every) {
          const reading = completion ? completion.reading : deps.work.assetReadingAt(asset.id, when.field, answeredAt);
          if (reading && reading.unit === when.unit && objectiveCycleNumber(rule, row.cycle) !== undefined) {
            const target = reading.value + (when.direction === 'rising' ? 1 : -1) * when.every;
            if (!Number.isFinite(target)) throw new Error('The next usage target is out of range');
            const rules = asset.rules.map(item => item.id === rule.id ? { ...item, when: { ...when, target } } : item);
            next = deps.work.writeAsset({ id: asset.id, source_id: asset.source_id,
              source: { kind: 'owner', ref: `completion:${commitment.id}` }, rules }, now());
          }
        }
      }
      if (next !== asset) rows.rearm(row.id, now());
      rows.queueCloseOutcome({ occurrence: row, commitment, asset: next, ...(rule ? { rule } : {}) });
      rows.markCloseProcessed(row.id, now());
      return next;
    })();
  };
  // §6.3 — store the act-by a situation read selects by. It runs in one
  // synchronous step from a fresh read, so a write during the reconcile's
  // awaits is either in it or leaves the asset dirty.
  const index = (id: string): void => {
    const asset = deps.work.readAsset(id);
    if (!asset || asset.deleted_at != null || !['live', 'stale_unreachable'].includes(asset.sync_state)) { clockIndex.forget(id); return; }
    const at = now(); const timeZone = deps.timeZone();
    const tags = { zone: timeZone, class_id: asset.class_id ?? null, travel_document: isTravelDocument(asset), places: assetPlaceLabels(asset) };
    if (!live(asset)) { clockIndex.write(id, [], tags, at); return; }
    const occurrences = rows.byAsset(id);
    const view = (commitments: boolean) => assetRuleTimings(asset, { work: deps.work, occurrences, commitments, now: at, timeZone });
    clockIndex.write(id, assetClockRows(asset, view(true), view(false), at), tags, at);
  };
  // A task an asset's retirement or deletion closed, or one the owner closed just
  // before, is a close like any other: it is counted (`clock.closure`) and resolves its
  // situation. `processClose` never runs for an asset that left, and the cycle's end
  // marks the row processed, so these closes were never reported. Only the facts a
  // close would advance stay as they are: the asset keeps no clocks now.
  const queueLeftClose = (row: AssetOccurrence, asset: Asset | null): void => {
    if (!asset || !row.commitment_id || rows.get(row.id)?.close_processed_at != null) return;
    const commitment = deps.work.readCommitment(row.commitment_id);
    if (!commitment || commitment.lifecycle_state === 'pending') return;
    const rule = asset.rules.find(rule => rule.id === row.rule_id);
    rows.queueCloseOutcome({ occurrence: row, commitment, asset, ...(rule ? { rule } : {}) });
  };
  const reconcile = async (id: string): Promise<void> => {
    let asset = deps.work.readAssetEffective(id);
    const previous = rows.byAsset(id).filter(row => !row.replaced);
    if (!live(asset)) {
      for (const row of previous) { await close(row, 'cancelled'); queueLeftClose(row, asset); await endCycle(row); }
      index(id);
      return;
    }
    const at = now();
    for (const row of previous) {
      const before: Asset = asset;
      asset = processClose(row, asset, asset.rules.find(rule => rule.id === row.rule_id));
      if (asset !== before) deps.dispatchers.ruleAssetWritten(asset, before);
    }
    const enabled = new Map(asset.rules.filter(rule => rule.enabled).map(rule => [rule.id, rule]));
    for (const row of previous) {
      if (row.trigger_kind === 'rule' && !enabled.has(row.rule_id)) await close(row, 'cancelled');
      else if (row.commitment_id && deps.work.readCommitment(row.commitment_id)?.lifecycle_state !== 'pending') await deps.withdraw?.(row.id);
    }
    edges.reconcileRecordEdges({ source_id: asset.source_id, source_record_id: asset.id, owner_kind: 'asset', owner_local_id: asset.id,
      desired: asset.belongs_to ? [{ local_field: 'belongs_to', target_kind: 'asset', target_local_id: asset.belongs_to,
        target_scoped_key: `work:asset:local:${asset.belongs_to}` }] : [] }, at);
    for (const rule of enabled.values()) {
      const history = assetRuleReadings(deps.work, asset.id, rule);
      const priorRows = previous.filter(row => row.rule_id === rule.id && row.trigger_kind === 'rule');
      const { clock, effect } = planAssetRule({ asset, rule, occurrences: priorRows, readings: history,
        readCommitment: deps.work.readCommitment, now: at, timeZone: deps.timeZone() });
      if (effect === 'recover') {
        for (const row of priorRows) { await close(row, 'fulfilled'); rows.rearm(row.id, at); }
        continue;
      }
      // `4.10 — marking a state expected dismisses it without rearming.
      if (effect === 'dismiss') { for (const row of priorRows) await close(row, 'cancelled'); continue; }
      if (effect === 'hold') continue;
      const targetId = identity(asset.id, rule, clock.cycle);
      // §5.1 — a later expiry with no reminder due yet renewed the open obligation,
      // which closes as done; a date that only moved within its reminders re-dates
      // it, and the replaced occurrence is retired.
      for (const row of priorRows) if (row.id !== targetId && row.commitment_id && deps.work.readCommitment(row.commitment_id)?.lifecycle_state === 'pending') {
        await close(row, replacedTaskOutcome(rule, clock, row.cycle));
        if (row.cycle !== clock.cycle) rows.rearm(row.id, at);
      }
      const current = rows.get(targetId);
      // 2026-12-24 (D-343 §10.63) — a closed round its date had moved off, that date back: due again, as a new reminder.
      const back = current?.commitment_id && closedRoundIsBack(rule, current)
        && deps.work.readCommitment(current.commitment_id)?.lifecycle_state !== 'pending' ? current : undefined;
      if (!clock.active && !clock.question && (!current || back)) continue;
      const row = materialize(asset, rule, clock, at, 'rule', back);
      if (row.commitment_id) {
        const existing = deps.work.readCommitment(row.commitment_id);
        if (existing?.lifecycle_state === 'pending') {
          let due = clock.due_on ? calendarDayMs(clock.due_on)! : undefined;
          if (rule.when.kind === 'objective' && rule.when.mode === 'usage') {
            const reading = asset.readings[rule.when.field]; const sign = rule.when.direction === 'rising' ? 1 : -1;
            if (reading && (reading.value - rule.when.target) * sign >= 0 && existing.promised_for_at !== undefined && due !== undefined) due = Math.min(due, existing.promised_for_at);
          }
          const statement = statementFor(rule, asset, clock);
          if (existing.promised_for_at !== due || existing.statement !== statement || existing.expiry_policy !== rule.expiry_policy) {
            const due_status = classifyCommitmentDueStatus({ ...existing, promised_for_at: due }, at, undefined, deps.timeZone());
            const updated = deps.work.writeCommitment({ ...existing, promised_for_at: due, statement, expiry_policy: rule.expiry_policy, due_status,
              ...(due_status !== existing.due_status ? { state_changed_at: at, due_status_changed_at: at } : {}) }, at);
            deps.dispatchers.ruleCommitmentWritten(updated, existing);
          }
        }
      }
    }
    if (deps.cycleEnded) for (const row of previous) if (!row.commitment_id && row.close_processed_at === null && noticeOver(row, asset)) await endCycle(row);
    index(id);
  };
  const reconcileAsset: AssetOccurrenceService['reconcileAsset'] = id => {
    const previous = running.get(id) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => reconcile(id)); running.set(id, next);
    void next.finally(() => { if (running.get(id) === next) running.delete(id); }).catch(() => {});
    return next;
  };
  const retireAsset: AssetOccurrenceService['retireAsset'] = async id => {
    await reconcileAsset(id);
    const parent = deps.work.readAsset(id);
    if (!parent || parent.deleted_at != null) { edges.deleteForTarget('asset', id); edges.tombstoneForRecord('recued.asset', id, now()); return; }
    if (live(parent)) return;
    for (const item of deps.work.listAssetChildren(id)) {
      // Earlier children may have awaited a reconcile. Confirm this link before
      // applying retirement, including while assets are being replaced.
      const child = deps.work.readAsset(item.id);
      if (!live(child) || child.belongs_to !== id || child.created_at !== item.created_at) continue;
      if (child.retirement === 'part') {
        const retired = deps.work.writeAsset({ id: child.id, source_id: child.source_id, source: { kind: 'owner', ref: `retirement:${id}` }, status: parent.status }, now());
        deps.dispatchers.ruleAssetWritten(retired, child);
        await retireAsset(child.id);
      } else {
        const clocks = child.rules.filter(rule => rule.enabled && rule.when.kind === 'expiry')
          .map(rule => ({ rule, clock: evaluateAssetRuleClock(child, rule, { now: now(), timeZone: deps.timeZone() }) }))
          .filter(plan => plan.clock.due_on !== null).sort((a, b) => a.clock.due_on!.localeCompare(b.clock.due_on!));
        const due = clocks[0]?.clock.due_on ?? assetDateAt(now(), deps.timeZone());
        const today = assetDateAt(now(), deps.timeZone());
        const daysUntilNotice = Math.max(0, (calendarDayMs(due)! - calendarDayMs(today)!) / 86_400_000);
        const schedule = clocks[0]?.rule.schedule ?? { before: [], on_day: true };
        const ruleId = `retirement_${createHash('sha256').update(JSON.stringify([id, parent.status, parent.field_sources.status?.at ?? parent.created_at])).digest('hex').slice(0, 24)}`;
        const rule: AssetRule = { id: ruleId,
          title: `Cancel or transfer ${child.name} after ${parent.name} was ${parent.status}`, enabled: true, muted: false, pinned: false,
          when: { kind: 'expiry', field: 'cancel_or_transfer_on' }, consequence: 'floor', reaction: { notify: true, occurrence: 'action', emit: false },
          expiry_policy: 'escalate_overdue', schedule: { ...schedule,
            before: [...schedule.before, { amount: daysUntilNotice, unit: 'days' }],
            after: schedule.after ?? { amount: 1, unit: 'weeks' } } };
        if (!child.rules.some(item => item.id === ruleId)) {
          const updated = deps.work.writeAsset({ id: child.id, source_id: child.source_id, source: { kind: 'owner', ref: `retirement:${id}` },
            dates: { cancel_or_transfer_on: due }, rules: [...child.rules, rule] }, now());
          deps.dispatchers.ruleAssetWritten(updated, child);
        }
        // This consequence is visible as an editable rule on the contract,
        // including its actual notice date and reminder schedule.
        await reconcileAsset(child.id);
      }
    }
    deps.work.acknowledgeAssetRetirement(id);
  };
  return {
    reconcileAsset, retireAsset,
    async reconcileClosed(commitment_id) {
      const row = rows.byCommitment(commitment_id);
      if (row) await reconcileAsset(row.asset_id);
    },
    async replaceCancelledTask(asset, rule, clock, expected) {
      const old = rows.get(identity(asset.id, rule, clock.cycle));
      if (!live(asset) || !rule.enabled || rule.reaction.occurrence !== 'action' || clock.question || clock.recovered
        || !old || old.replaced || old.trigger_kind !== 'rule' || old.commitment_id !== expected
        || deps.work.readCommitment(expected)?.lifecycle_state !== 'cancelled') {
        throw new Error('Review the current task before creating a replacement.');
      }
      materialize(asset, rule, clock, now(), 'rule', old);
      await reconcileAsset(asset.id);
    },
    serviceVisits(asset, offset, canAttachReceipt, visitId) {
      if (visitId !== undefined && (typeof visitId !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(visitId)))
        throw new Error('Choose a saved service visit.');
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid service history page');
      const can_log = canLogService(asset);
      if (!can_log && visits.latestDate(asset.id) === null) return undefined;
      const at = now(); const timeZone = deps.timeZone();
      const occurrences = can_log ? rows.byAsset(asset.id) : [];
      const next_due = can_log ? serviceRules(asset).flatMap((rule): YoursServiceDue[] => {
        try {
          const clock = serviceClock(asset, rule, occurrences, at, timeZone);
          if (isAssetDate(clock.due_on)) {
            const due = { rule_id: rule.id, title: rule.title, due_on: clock.due_on, ...(clock.mileage ? { mileage: clock.mileage } : {}) };
            if (!deps.serviceCalendar) return [due];
            const { saved, revision } = appointmentSlot(asset, rule, clock);
            return [{ ...due, appointment_revision: revision,
              ...(saved?.event ? { appointment: deps.serviceCalendar.read(saved.event) } : {}) }];
          }
        } catch (error) { log(error); }
        return [];
      }) : [];
      const history = deps.db.transaction(() => ({ ...visits.page(asset.id, offset, visitId), cost_summary: visits.costSummary(asset.id) }))();
      return { asset_id: asset.id, can_log, can_attach_receipt: can_log && canAttachReceipt,
        ...(canCorrectService(asset) ? { can_correct: true as const } : {}), today: assetDateAt(at, timeZone),
        next_due, ...history };
    },
    serviceAppointmentChoices(query) {
      if (typeof query !== 'string' || query.length > 256) throw new Error('Enter a Calendar search up to 256 characters.');
      if (!deps.serviceCalendar) throw new Error('Calendar appointments are unavailable.');
      return deps.serviceCalendar.choices(query.trim());
    },
    setServiceAppointment(input) {
      const calendar = deps.serviceCalendar;
      if (!calendar) throw new Error('Calendar appointments are unavailable.');
      const { asset_id, rule_id, expected_revision } = input;
      const event = input.event === null ? null : readServiceAppointmentRef(input.event);
      if (typeof asset_id !== 'string' || !asset_id || typeof rule_id !== 'string' || !rule_id
        || typeof expected_revision !== 'string' || !/^[0-9a-f]{64}$/u.test(expected_revision) || event === undefined) {
        throw new Error('Choose a service and a saved Calendar event.');
      }
      deps.db.transaction(() => {
        const asset = deps.work.readAsset(asset_id);
        const rule = asset && serviceRules(asset).find(rule => rule.id === rule_id);
        if (!asset || !canLogService(asset) || !rule) throw new Error('This service is unavailable.');
        const clock = serviceClock(asset, rule, rows.byAsset(asset_id), now(), deps.timeZone());
        if (!isAssetDate(clock.due_on)) throw new Error('This service needs a due date before you can link an appointment.');
        const { cycle, saved, revision } = appointmentSlot(asset, rule, clock);
        if (JSON.stringify(saved?.event ?? null) === JSON.stringify(event)) return;
        if (revision !== expected_revision) throw new Error('This service or appointment changed. Reopen it to continue.');
        if (event && calendar.read(event).state !== 'booked') throw new Error('This event is unavailable. Choose a current Calendar event.');
        visits.setAppointment(asset_id, rule_id, cycle, randomUUID(), event);
      }).immediate();
    },
    reviewServiceCorrection(input) {
      return deps.db.transaction(() => planServiceCorrection(correctionInput(input)).review)();
    },
    async correctServiceVisit(raw) {
      const input = correctionInput(raw), { asset_id, request_id, visit_id, serviced_on } = input;
      if (typeof raw.review_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(raw.review_revision)) throw new Error('Review the service correction first.');
      const requestDigest = digest([input, raw.review_revision]);
      const outcome = deps.db.transaction(() => {
        const replay = visits.correction(asset_id, request_id);
        if (replay) {
          if (replay.request_digest !== requestDigest) throw new Error('This request already saved a different correction.');
          return { reconcile: replay.anchor_visit_id !== null };
        }
        const plan = planServiceCorrection(input);
        if (plan.review.revision !== raw.review_revision) throw new Error('The service schedule changed. Review the correction again.');
        const at = now();
        visits.correct(asset_id, plan.visit, input, requestDigest, plan.anchor?.id ?? null, at);
        if (plan.dateChanged) rows.correctServiceDate(asset_id, ASSET_SERVICE_VISIT_SOURCE_PREFIX + visit_id, serviced_on);
        if (!plan.anchor) return { reconcile: false };
        const updated = deps.work.writeAsset({ id: asset_id, source_id: plan.asset.source_id,
          source: { kind: 'owner', ref: plan.sourceRef }, dates: { [SERVICE_DATE]: plan.anchor.serviced_on },
          ...(plan.nextRules ? { rules: plan.nextRules } : {}) }, at);
        return { reconcile: true, before: plan.asset, updated };
      }).immediate();
      if (outcome.updated) deps.dispatchers.ruleAssetWritten(outcome.updated, outcome.before);
      if (outcome.reconcile) await reconcileAsset(asset_id);
    },
    async logServiceVisit(input, retainReceipt) {
      const { asset_id, request_id, serviced_on, receipt } = input;
      const at = now(); const timeZone = deps.timeZone();
      if (typeof asset_id !== 'string' || !asset_id.trim()) throw new Error('Choose a vehicle or boiler.');
      if (typeof request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(request_id)) throw new Error('A stable service request is required.');
      if (!isAssetDate(serviced_on)) throw new Error('Choose the actual service date, today or earlier.');
      const work_performed = typeof input.work_performed === 'string' ? input.work_performed.trim() : '';
      if (!work_performed || work_performed.length > 2000) throw new Error('Describe the work performed in 2,000 characters or fewer.');
      if (receipt !== undefined && (!receipt || typeof receipt.file_id !== 'string' || !receipt.file_id || receipt.file_id.length > 256
        || typeof receipt.selection_revision !== 'string' || !receipt.selection_revision || receipt.selection_revision.length > 256)) {
        throw new Error('Choose a receipt from Files.');
      }
      const cost = input.cost === undefined ? undefined : serviceCost(input.cost);
      const odometer = input.odometer === undefined ? undefined : serviceOdometer(input.odometer);
      const requestDigest = digest([serviced_on, work_performed, receipt?.file_id, receipt?.selection_revision,
        ...(cost ? [cost] : []), ...(odometer ? [{ odometer }] : [])]);
      const saved = deps.db.transaction(() => {
        const replay = visits.get(asset_id, request_id);
        if (replay) {
          if (replay.request_digest !== requestDigest) throw new Error('This request already logged different service details. Open a new service log.');
          return { advanced: replay.advanced === 1 };
        }
        if (serviced_on > assetDateAt(at, timeZone)) throw new Error('Choose the actual service date, today or earlier.');
        const asset = deps.work.readAsset(asset_id);
        if (!asset || !canLogService(asset)) throw new Error('Choose an active local vehicle or boiler.');
        if (odometer && asset.class_id !== 'vehicle') throw new Error('Odometer readings belong to vehicles.');
        const advanced = serviced_on > (asset.dates[SERVICE_DATE] ?? '') && serviced_on > (visits.latestDate(asset_id) ?? '');
        const rules = serviceRules(asset);
        if (advanced && !odometer && rules.some(rule => rule.when.kind === 'interval' && rule.when.mileage))
          throw new Error('Enter the odometer at service to start the next mileage interval.');
        if (receipt && !retainReceipt) throw new Error('Saved receipts are unavailable.');
        const retained = receipt && retainReceipt?.(receipt);
        visits.insert(asset_id, { id: request_id, serviced_on, work_performed,
          ...(retained ? { receipt: retained } : {}), ...(cost ? { cost } : {}), ...(odometer ? { odometer } : {}) }, requestDigest, advanced, at);
        if (!advanced) return { advanced };

        visits.clearAppointments(asset_id);
        const occurrences = rows.byAsset(asset_id);
        const nextRules = asset.rules.some(rule => rule.when.kind === 'interval' && rule.when.mileage)
          ? serviceMileageRules(asset.rules, serviced_on, odometer ?? null) : undefined;
        const evidence_ref = ASSET_SERVICE_VISIT_SOURCE_PREFIX + request_id;
        const ref = occurrences.some(row => row.cycle.startsWith(`${serviced_on}:`))
          ? `${evidence_ref}|${digest(['service.log', request_id])}` : evidence_ref;
        const updated = deps.work.writeAsset({ id: asset_id, source_id: asset.source_id, source: { kind: 'owner', ref },
          dates: { [SERVICE_DATE]: serviced_on }, ...(nextRules ? { rules: nextRules } : {}) }, at);
        const settled: Array<{ before: Commitment; after: Commitment }> = [];
        for (const rule of rules) {
          const id = identity(asset_id, rule, serviceClock(asset, rule, occurrences, at, timeZone).cycle);
          const row = occurrences.find(occurrence => occurrence.id === id);
          const before = row?.commitment_id ? deps.work.readCommitment(row.commitment_id) : null;
          if (row && odometer && rule.when.kind === 'interval' && rule.when.mileage && before?.lifecycle_state === 'fulfilled'
            && rows.completion(row.id)?.known === false) {
            rows.confirmCompletion(row.id, serviced_on, { ...odometer, as_of: calendarDayMs(serviced_on)!, evidence: [{ collection: 'asset', id: asset_id }] });
          }
          if (row && before?.lifecycle_state === 'pending' && before.deleted_at == null && before.sync_state === 'live'
            && before.derivation === 'rule_emitted' && before.source_id === 'recued.commitment') {
            // A real service fulfills the due item. A request for the missing date
            // has been answered and can be retired.
            const after = deps.work.writeCommitment({ ...before, lifecycle_state: row.question ? 'cancelled' : 'fulfilled',
              lifecycle_changed_at: at, state_changed_at: at, updated_at: at }, at);
            if (!row.question) rows.recordServiceCompletion(row.id, serviced_on, at, evidence_ref);
            rows.queueCloseOutcome({ occurrence: row, commitment: after, asset: updated, rule });
            rows.markCloseProcessed(row.id, at); rows.rearm(row.id, at);
            settled.push({ before, after });
            if (!row.question) continue;
          }
          const evidenceId = createHash('sha256').update(JSON.stringify([asset_id, rule.id, evidence_ref])).digest('hex');
          rows.recordService({ id: evidenceId, asset_id, rule_id: rule.id, on: serviced_on, evidence_ref, at });
        }
        return { advanced, changes: { asset, updated, settled } };
      }).immediate();
      if (saved.changes) {
        const { asset, updated, settled } = saved.changes;
        deps.dispatchers.ruleAssetWritten(updated, asset);
        for (const { before, after } of settled) deps.dispatchers.ruleCommitmentWritten(after, before);
        try { await reconcileAsset(asset_id); } catch (error) { log(error); }
      }
      return { advanced: saved.advanced };
    },
    async completeOccurrence(input) {
      if (!Number.isFinite(input.answered_at) || input.answered_at > now()) throw new Error('Invalid completion time');
      const row = rows.get(input.occurrence_id);
      const asset = row ? deps.work.readAssetEffective(row.asset_id) : null;
      const rule = asset?.rules.find(item => item.id === row?.rule_id);
      if (!row?.commitment_id || row.question || !live(asset) || !rule?.enabled) return;
      // D-325 §15.7 (2026-10-24) — Done on a reminder sent before Done was dropped does not
      // renew a passport: only its new date does. The press settles that reminder; the task
      // stays open, and its next reminder still comes.
      if (assetRenewal(asset, rule) || (rule.when.kind === 'interval' && rule.when.mileage)) return;
      const commitment = deps.work.readCommitment(row.commitment_id);
      if (!commitment || !['pending', 'fulfilled'].includes(commitment.lifecycle_state)) return;
      const usage = rule.when.kind === 'objective' && rule.when.mode === 'usage';
      const reading = usage
        ? deps.work.assetReadingAt(asset.id, rule.when.field, input.answered_at) : null;
      // Save the evidence before a semantic close or any downstream network
      // withdrawal. A retry cannot use tomorrow's odometer for today's service.
      const known = input.owner_action === true && (!usage || reading !== null);
      rows.recordCompletion(row.id, input.answered_at, reading, known, input.owner_action === true);
      if (commitment.lifecycle_state === 'pending') await close(row, 'fulfilled');
      await reconcileAsset(asset.id);
    },
    async confirmCompletion(input) {
      const row = rows.get(input.occurrence_id); const receipt = row ? rows.completion(row.id) : null;
      const asset = row ? deps.work.readAsset(row.asset_id) : null; const rule = asset?.rules.find(rule => rule.id === row?.rule_id);
      if (!row || row.subject_kind === 'occasion' || !live(asset) || !rule || !receipt) throw new Error('The original completed clock is unavailable');
      if (receipt.known !== false && receipt.owner_action === true) return;
      if (calendarDayMs(input.on) === null || input.on > assetDateAt(now(), deps.timeZone())) throw new Error('Choose the actual service date');
      let next: Asset = asset;
      deps.db.transaction(() => {
        if (rule.when.kind === 'interval') {
          const odometer = rule.when.mileage ? serviceOdometer(input.reading) : undefined;
          if (!asset.dates[rule.when.field] || asset.dates[rule.when.field]! < input.on) next = deps.work.writeAsset({ id: asset.id, source_id: asset.source_id,
            source: { kind: 'owner', ref: `confirmed-completion:${row.id}` }, dates: { [rule.when.field]: input.on },
            ...(odometer ? { rules: serviceMileageRules(asset.rules, input.on, odometer) } : {}) }, now());
        } else if (rule.when.kind === 'objective' && rule.when.mode === 'usage' && rule.when.every) {
          const when = rule.when; const reading = input.reading;
          if (!reading || !Number.isFinite(reading.value) || reading.unit !== when.unit || objectiveCycleNumber(rule, row.cycle) === undefined) throw new Error('Confirm the actual service reading in the rule’s unit; a changed rule needs separate review');
          const target = reading.value + (when.direction === 'rising' ? 1 : -1) * when.every!;
          if (!Number.isFinite(target)) throw new Error('The next usage target is out of range');
          next = deps.work.writeAsset({ id: asset.id, source_id: asset.source_id, source: { kind: 'owner', ref: `confirmed-completion:${row.id}` },
            rules: asset.rules.map(item => item.id === rule.id ? { ...item, when: { ...when, target } } : item) }, now());
        } else throw new Error('This clock does not use a service date or reading');
        rows.confirmCompletion(row.id, input.on, input.reading ? { ...input.reading, as_of: calendarDayMs(input.on)!, evidence: [{ collection: 'asset', id: asset.id }] } : null);
        if (next !== asset) rows.rearm(row.id, now());
      })();
      if (JSON.stringify(asset) !== JSON.stringify(next)) deps.dispatchers.ruleAssetWritten(next, asset);
      await reconcileAsset(asset.id);
    },
    async tick() {
      if (ticking || deps.isVaultUnlocked?.() === false) return;
      ticking = true;
      try {
        // One asset's failure is logged and retried next tick; it never stops another's clocks.
        for (const job of deps.work.pendingAssetRetirements()) await retireAsset(job.asset_id).catch(log);
        const seen = new Set<string>();
        for (let cursor = ''; ;) {
          const page = deps.work.walkByAssetId(cursor, 100); if (!page.length) break;
          for (const asset of page) { seen.add(asset.id); await reconcileAsset(asset.id).catch(log); }
          cursor = page.at(-1)!.id;
        }
        for (const row of rows.all()) if (row.subject_kind !== 'occasion' && !seen.has(row.asset_id)) { await close(row, 'cancelled'); await endCycle(row); }
        for (const pending of rows.pendingRuleEvents()) {
          if (!deps.emitRule) continue;
          const occurrence = rows.get(pending.occurrence_id)!;
          if (occurrence.subject_kind === 'occasion') continue;
          const asset = deps.work.readAssetEffective(occurrence.asset_id);
          const rule = asset?.rules.find(rule => rule.id === occurrence.rule_id);
          if (!live(asset) || !rule?.enabled || !rule.reaction.emit) { rows.acknowledgeRuleEvent(occurrence.id); continue; }
          const clock = evaluateAssetRuleClock(asset, rule, { now: now(), timeZone: deps.timeZone(),
            readings: assetRuleReadings(deps.work, asset.id, rule) });
          await deps.emitRule({ occurrence, asset, rule, clock }); rows.acknowledgeRuleEvent(occurrence.id);
        }
        for (const outcome of rows.pendingCloseOutcomes()) {
          if (!deps.outcome) continue;
          await deps.outcome(outcome); rows.acknowledgeCloseOutcome(outcome.occurrence.id);
        }
      } finally { ticking = false; }
    },
    async recordLastDone(input) {
      if (!input.confirmed || !input.evidence_ref.trim() || calendarDayMs(input.on) === null) throw new Error('Last-done evidence requires owner confirmation and a real date');
      const asset = deps.work.readAsset(input.asset_id);
      const rule = asset?.rules.find(rule => rule.id === input.rule_id);
      if (!live(asset) || rule?.when.kind !== 'interval') throw new Error('No live interval rule');
      if (input.on > assetDateAt(now(), deps.timeZone())) throw new Error('A last-done date cannot be in the future');
      rows.recordService({ id: createHash('sha256').update(JSON.stringify([asset.id, rule.id, input.on, input.evidence_ref])).digest('hex'),
        asset_id: asset.id, rule_id: rule.id, on: input.on, evidence_ref: input.evidence_ref, at: now() });
      if (asset.dates[rule.when.field] && input.on < asset.dates[rule.when.field]!) return;
      // Approval is an owner action; retain the evidence identity in provenance.
      const updated = deps.work.writeAsset({ id: asset.id, source_id: asset.source_id, source: { kind: 'owner', ref: input.evidence_ref }, dates: { [rule.when.field]: input.on } }, now());
      deps.dispatchers.ruleAssetWritten(updated, asset);
      const anchor = assetIntervalAnchor(updated, rule.when.field);
      for (const row of rows.byAsset(asset.id).filter(row => row.rule_id === rule.id && !row.cycle.startsWith(`${anchor}:`))) {
        if (row.commitment_id && deps.work.readCommitment(row.commitment_id)?.lifecycle_state === 'pending') {
          await close(row, row.question ? 'cancelled' : 'fulfilled'); rows.rearm(row.id, now());
        }
        const closed = row.commitment_id ? deps.work.readCommitment(row.commitment_id) : null;
        if (closed && closed.lifecycle_state !== 'pending' && row.close_processed_at === null) {
          deps.db.transaction(() => {
            rows.queueCloseOutcome({ occurrence: row, commitment: closed, asset: deps.work.readAsset(asset.id)!, rule });
            rows.markCloseProcessed(row.id, now());
          })();
        }
      }
      await reconcileAsset(asset.id);
    },
    async recordRenewal(input) {
      if (!input.confirmed || !input.evidence_ref.trim() || calendarDayMs(input.on) === null) throw new Error('Renewal evidence requires owner confirmation and a real date');
      const asset = deps.work.readAsset(input.asset_id); const rule = asset?.rules.find(rule => rule.id === input.rule_id);
      if (!live(asset) || rule?.when.kind !== 'expiry') throw new Error('No live expiry rule');
      const before = asset.dates[rule.when.field];
      const previousReceipt = asset.field_sources[`dates.${rule.when.field}`]?.ref;
      if (before && (input.on < before || input.on === before && previousReceipt !== input.evidence_ref)) throw new Error('A renewal needs a later date');
      // The owner explicitly accepts this replacement date. That action is
      // authoritative even when the old date was typed by the owner; a raw
      // lower-ranked document contribution still cannot overwrite it.
      const updated = deps.work.writeAsset({ id: asset.id, source_id: asset.source_id, source: { kind: 'owner', ref: input.evidence_ref },
        dates: { [rule.when.field]: input.on } }, now());
      for (const row of rows.byAsset(asset.id).filter(row => row.rule_id === rule.id && row.cycle !== input.on)) {
        if (row.commitment_id && deps.work.readCommitment(row.commitment_id)?.lifecycle_state === 'pending') { await close(row, 'fulfilled'); rows.rearm(row.id, now()); }
        const closed = row.commitment_id ? deps.work.readCommitment(row.commitment_id) : null;
        if (closed && closed.lifecycle_state !== 'pending' && row.close_processed_at === null) deps.db.transaction(() => {
          rows.queueCloseOutcome({ occurrence: row, commitment: closed, asset: updated, rule }); rows.markCloseProcessed(row.id, now());
        })();
      }
      if (JSON.stringify(updated) !== JSON.stringify(asset)) deps.dispatchers.ruleAssetWritten(updated, asset);
      await reconcileAsset(asset.id);
    },
  };
};
