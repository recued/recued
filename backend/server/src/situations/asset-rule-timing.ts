import { calendarDayMs, dueSpan, evaluateAssetRuleClock, type Asset, type AssetRule, type AssetRuleClock, type SituationWindow } from '@recued/contracts';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import type { AssetOccurrence } from '../storage/asset-occurrence-store.js';
import type { AssetClockRow } from '../storage/asset-clock-store.js';
import { assetIntervalCycle, assetObjectiveCycle, closedRoundIsBack } from './asset-interval-cycle.js';

// A later expiry outside the active reminder window fulfils the previous task.
// Both the review and the reconciler use this decision when the cycle changes.
export const replacedTaskOutcome = (rule: AssetRule, clock: AssetRuleClock, cycle: string) =>
  rule.when.kind === 'expiry' && !clock.active && !clock.question
    && calendarDayMs(cycle) !== null && calendarDayMs(clock.cycle) !== null && clock.cycle > cycle
    ? 'fulfilled' as const : 'cancelled' as const;

const DAY = 86_400_000;
const MAX_TIME = 8.64e15;
/** An asset's own place labels, which its children inherit when they have none. */
export const assetPlaceLabels = (asset: Pick<Asset, 'anchors'>): string[] =>
  asset.anchors.flatMap(anchor => anchor.kind === 'place' && typeof anchor.name === 'string' && anchor.name.trim() ? [anchor.name] : []);
/** A document the travel validity table checks against a trip. */
export const isTravelDocument = (asset: Pick<Asset, 'class_id' | 'settings'>): boolean => asset.class_id === 'passport' || asset.settings.travel_document === true;
/** A visa, which a trip check lists for its holder: the built-in class or a pack's
 * (`travel_visa`), as the Yours form decides. */
export const isVisa = (asset: Pick<Asset, 'class_id'>): boolean => /(^|_)visa$/u.test(asset.class_id ?? '');
/** D-325 §15.7 (2026-10-24) — a class's own expiry task (a passport's renewal, a policy's
 * renewal or notice date, a vehicle's legal check) is done when a later date replaces
 * its own, never by Done alone. Done kept the old date, so the task closed and its
 * clock sent nothing more until the owner changed that date. An expiry rule the owner
 * made, and a retirement's deadline, are one-off: Done closes those, as it does a task
 * whose asset left use. Dates, rules and settings are an asset's own, so the stored
 * asset answers this as its effective view would. */
export const assetRenewal = (asset: Pick<Asset, 'dates' | 'settings' | 'status' | 'deleted_at'>, rule: AssetRule): { field: string; current: string } | null => {
  if (asset.deleted_at != null || !['active', 'lent'].includes(asset.status) || !rule.enabled
    || rule.when.kind !== 'expiry' || rule.reaction.occurrence !== 'action') return null;
  const current = asset.dates[rule.when.field]; const own = asset.settings.class_rule_ids;
  return typeof current === 'string' && Array.isArray(own) && own.includes(rule.id) ? { field: rule.when.field, current } : null;
};
/** One enabled rule's clock as the situation query reads it. A reader without
 * the commitment grant sees the first cycle and never a commitment's lifecycle. */
export interface AssetRuleTiming {
  rule: AssetRule;
  clock: AssetRuleClock;
  /** Recovered, or the commitment of its cycle is no longer pending. */
  settled: boolean;
  /** The pending commitment this clock stands for. */
  represents?: string;
  when?: SituationWindow;
  act_by?: number;
  /** A notice's act-by lapses once its due day has ended. */
  lapses_at?: number;
}
export const assetRuleReadings = (work: Pick<WorkEntityStore, 'assetReadingHistory'>, id: string, rule: AssetRule) => {
  if (rule.when.kind === 'objective') return work.assetReadingHistory(id, rule.when.field);
  if (rule.when.kind === 'interval' && rule.when.mileage) return work.assetReadingHistory(id, 'odometer');
  return [];
};

export const assetRuleTimings = (asset: Asset, input: {
  work: Pick<WorkEntityStore, 'readCommitment' | 'assetReadingHistory'>;
  occurrences: readonly AssetOccurrence[];
  commitments: boolean;
  now: number;
  timeZone: string;
}): AssetRuleTiming[] => {
  const span = (day: string): SituationWindow => { const due = dueSpan(calendarDayMs(day)!, input.timeZone); return { from: due.start, to: due.end }; };
  return asset.rules.filter(rule => rule.enabled).map(rule => {
    const clock = evaluateAssetRuleClock(asset, rule, { now: input.now, timeZone: input.timeZone,
      ...(input.commitments ? { cycle: assetIntervalCycle({ asset, rule, occurrences: input.occurrences,
        readCommitment: input.work.readCommitment, now: input.now, timeZone: input.timeZone })
        ?? assetObjectiveCycle({ rule, occurrences: input.occurrences, readCommitment: input.work.readCommitment }) } : {}),
      readings: assetRuleReadings(input.work, asset.id, rule) });
    const timing: AssetRuleTiming = { rule, clock, settled: clock.recovered };
    if (input.commitments && !clock.recovered) {
      const cycle = input.occurrences.find(row => !row.replaced && row.rule_id === rule.id && row.cycle === clock.cycle && Boolean(row.commitment_id) === (rule.reaction.occurrence === 'action'));
      if (cycle?.commitment_id) {
        if (input.work.readCommitment(cycle.commitment_id)?.lifecycle_state === 'pending') timing.represents = cycle.commitment_id;
        else timing.settled = !closedRoundIsBack(rule, cycle);
      }
    }
    if (clock.due_on) timing.when = span(clock.due_on);
    if (clock.act_by) timing.act_by = span(clock.act_by).from;
    if (clock.active && !clock.act_by && !clock.question) timing.act_by = rule.when.kind === 'condition'
      ? asset.observations[rule.when.field]?.as_of : rule.when.kind === 'objective' ? asset.readings[rule.when.field]?.as_of : undefined;
    if (rule.reaction.occurrence === 'notice' && timing.when) timing.lapses_at = timing.when.to;
    // D-340 §4 — a state holds over [as-of, until): that is its window, and the clock index
    // lets it lapse at `until` with no writer. A state with no `until` holds until cleared.
    if (rule.reaction.state && rule.when.kind === 'condition' && clock.active) {
      const condition = asset.observations[rule.when.field];
      if (condition) {
        timing.when = { from: condition.as_of, to: condition.until ?? MAX_TIME };
        if (condition.until !== undefined) timing.lapses_at = condition.until;
      }
    }
    if (clock.question) timing.act_by = asset.created_at;
    return timing;
  });
};

/** What the clock index keeps for one asset: each rule's earliest act-by and
 * latest lapse over both views, so an indexed read finds every asset that either
 * view would select. The read still computes the facts itself. Values a later
 * clock reading could move earlier without a write are bounded below. */
export const assetClockRows = (asset: Asset, owner: readonly AssetRuleTiming[], plain: readonly AssetRuleTiming[], now: number): AssetClockRow[] =>
  owner.map(timing => {
    const views = [timing, ...plain.filter(other => other.rule.id === timing.rule.id)];
    const acting = views.filter(view => view.act_by !== undefined);
    const lapsing = acting.filter(view => view.lapses_at !== undefined);
    let act_by_at = acting.length ? Math.min(...acting.map(view => view.act_by!)) : null;
    let lapses_at = acting.length && lapsing.length === acting.length ? Math.max(...lapsing.map(view => view.lapses_at!)) : null;
    // A reading or observation dated ahead of now starts counting only then.
    const when = timing.rule.when;
    const future = when.kind === 'condition' ? asset.observations[when.field] : when.kind === 'objective' ? asset.readings[when.field]
      : when.kind === 'interval' && when.mileage ? asset.readings.odometer : undefined;
    if (future && future.as_of > now) {
      const floor = future.as_of - (Math.ceil(when.kind === 'objective' ? when.lead_days : 0) + 2) * DAY;
      act_by_at = Math.min(act_by_at ?? floor, floor); lapses_at = null;
    }
    return { rule_id: timing.rule.id, title: timing.rule.title, cycle: timing.clock.cycle, act_by_at, lapses_at,
      when_from: lapsing.length ? Math.min(...lapsing.map(view => view.when!.from)) : null,
      when_to: lapsing.length ? Math.max(...lapsing.map(view => view.when!.to)) : null };
  });
