import type Database from 'better-sqlite3';
import { assetDateAt, ASSET_SERVICE_CORRECTION_SOURCE_PREFIX, isAssetDate, occasionNextDate, type Asset, type AssetRule, type Commitment } from '@recued/contracts';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { createAssetOccurrenceStore, type AssetOccurrence } from '../storage/asset-occurrence-store.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { classifyCommitmentDueStatus } from '../work-entity-due-status-sweep.js';
import { ReminderStaysClosedError } from '../work-entity-ingredients.js';
import { planAssetRule } from './asset-interval-cycle.js';
import { assetRuleReadings } from './asset-rule-timing.js';

/** What Yours asks the owner about one cycle: a completion's actual date, and the
 * last-done date a new clock needs. Retention keeps a cycle while either is open. */
export const completionQuestionKey = (occurrence_id: string): string => `completion:${occurrence_id}`;
export const lastDoneQuestionKey = (occurrence_id: string): string => `last-done:${occurrence_id}`;

/** Selected by the host after owner authentication, never from ingredient
 * input. A failed canonical write leaves no receipt for a later AI close. */
export const createOwnerCompletionWriter = (db: Database.Database, work: WorkEntityStore) => {
  const rows = createAssetOccurrenceStore(db);
  return (prior: Commitment, at: number, write: () => Commitment): Commitment => db.transaction(() => {
    const result = write();
    const row = rows.byCommitment(prior.id);
    if (!row) return result;
    const asset = row.subject_kind === 'occasion' ? null : work.readAssetEffective(row.asset_id);
    const rule = asset?.rules.find(rule => rule.id === row.rule_id);
    const usage = rule?.when.kind === 'objective' && rule.when.mode === 'usage' ? rule.when : null;
    const reading = usage && asset ? work.assetReadingAt(asset.id, usage.field, at) : null;
    // A vehicle's mileage interval advances from its actual service reading.
    const mileageService = rule?.when.kind === 'interval' && !!rule.when.mileage;
    rows.recordCompletion(row.id, at, reading, !row.question && !mileageService && (!usage || reading !== null), true);
    return result;
  })();
};

/** A commitment opened again, and the thing whose date or usage target went back with it. */
export interface ReopenedCommitment { readonly commitment: Commitment; readonly asset?: { readonly before: Asset; readonly after: Asset } }

/** 2026-12-24 (D-343 §10.63; the owner: "can the wrong be corrected if user tells model after the wrong") — the other way round:
 *  a kept or cancelled commitment opened again, in the transaction that opens it, as if it had never closed. A reminder's round
 *  loses its receipt, and the date (or usage target) its close moved goes back to the one the round stands for (`cycle`).
 *  ⛔ Its clock must stand at that round again, read by the reconciler's own rule (`planAssetRule`): one its thing has moved on
 *  from since by another hand (a service logged, a new expiry date) would be closed again at the next pass, so it is refused
 *  with what brings it back, and nothing is written. */
export const createCommitmentReopenWriter = (db: Database.Database, work: WorkEntityStore, timeZone: () => string, now: () => number = () => Date.now()) => {
  const rows = createAssetOccurrenceStore(db);
  /** An occasion's step, whose clock keeps its close events itself (`occasion-clock-service.ts`) and closes one whose date moved. */
  const occasionStep = (prior: Commitment, row: AssetOccurrence): void => {
    const occasion = createProactiveHistoryStore(db, createProactiveProposalStore(db)).occasion(row.asset_id);
    const thing = occasion ? { asset_id: occasion.id, asset_name: occasion.title } : undefined;
    if (!occasion) throw new ReminderStaysClosedError(prior, 'gone');
    const rule = occasion.rules.find(item => item.id === row.rule_id);
    if (occasion.muted || !rule?.enabled || rule.muted) throw new ReminderStaysClosedError(prior, 'off', thing);
    if (occasionNextDate(occasion, assetDateAt(now(), timeZone())) !== row.cycle) throw new ReminderStaysClosedError(prior, 'moved', thing);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proactive_occasion_close_events'").get()) {
      db.prepare('DELETE FROM proactive_occasion_close_events WHERE id=?').run(row.id);
    }
  };
  /** What the close moved, as it stood: only a value the close itself wrote (`processClose`). */
  const putBack = (asset: Asset, rule: AssetRule, row: AssetOccurrence, commitment_id: string): Asset => {
    const closed = `completion:${commitment_id}`; const when = rule.when;
    if (when.kind === 'interval' && asset.field_sources[`dates.${when.field}`]?.ref === closed) {
      const [on, ...rest] = row.cycle.split(':');
      // A corrected service date keeps its revision, which is part of its rounds' keys (`assetIntervalAnchor`).
      const ref = rest.length > 1 ? `${ASSET_SERVICE_CORRECTION_SOURCE_PREFIX}${commitment_id}|${rest[0]!}` : `reopened:${commitment_id}`;
      return work.writeAsset({ id: asset.id, source_id: asset.source_id, source: { kind: 'owner', ref }, dates: { [when.field]: on! } }, now());
    }
    if (when.kind === 'objective' && asset.field_sources[`rules.${rule.id}`]?.ref === closed) {
      const target = Number(row.cycle.slice(when.field.length + 1).split(':')[0]);
      return work.writeAsset({ id: asset.id, source_id: asset.source_id, source: { kind: 'owner', ref: `reopened:${commitment_id}` },
        rules: asset.rules.map(item => item.id === rule.id ? { ...item, when: { ...when, target } } : item) }, now());
    }
    return asset;
  };
  return (prior: Commitment, write: () => Commitment): ReopenedCommitment => db.transaction(() => {
    const commitment = write();
    const row = rows.byCommitment(prior.id);
    if (!row) return { commitment };
    // A reminder that lapses with its day would lapse again at once.
    if (commitment.expiry_policy === 'strict_expire' && classifyCommitmentDueStatus(commitment, now(), undefined, timeZone()) === 'overdue') {
      throw new ReminderStaysClosedError(prior, 'lapsed');
    }
    rows.reopen(row.id);
    if (row.subject_kind === 'occasion') { occasionStep(prior, row); return { commitment }; }
    const before = work.readAssetEffective(row.asset_id);
    const thing = before ? { asset_id: before.id, asset_name: before.name } : undefined;
    if (!before || before.deleted_at != null || !['active', 'lent'].includes(before.status)) throw new ReminderStaysClosedError(prior, 'gone', thing);
    const rule = before.rules.find(item => item.id === row.rule_id);
    if (!rule?.enabled || rule.reaction.occurrence !== 'action') throw new ReminderStaysClosedError(prior, 'off', thing);
    const after = putBack(before, rule, row, prior.id);
    const current = after.rules.find(item => item.id === rule.id)!;
    const { effect, clock } = planAssetRule({ asset: after, rule: current, readings: assetRuleReadings(work, after.id, current),
      occurrences: rows.byAsset(after.id).filter(other => !other.replaced && other.rule_id === rule.id && other.trigger_kind === 'rule'),
      readCommitment: work.readCommitment, now: now(), timeZone: timeZone() });
    if (row.replaced || effect !== 'apply' || clock.cycle !== row.cycle) {
      const on = row.cycle.split(':')[0]!;
      throw new ReminderStaysClosedError(prior, 'moved', { ...thing!, field: rule.when.field, kind: rule.when.kind, ...(isAssetDate(on) ? { on } : {}) });
    }
    return { commitment, ...(after !== before ? { asset: { before, after } } : {}) };
  })();
};
