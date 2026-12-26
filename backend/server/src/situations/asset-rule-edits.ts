import { assetDateAt, RpcError, YOURS_RULE_FIELDS, validateAssetRule, type Asset, type AssetRule, type YoursCommand,
  type YoursRuleReview } from '@recued/contracts';
import type { AssetOccurrence, AssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import type { YoursServiceDeps } from './yours-service.js';
import { assetRuleTimings } from './asset-rule-timing.js';
import { learningDigest } from './learning.js';

type RuleWork = Pick<WorkEntityStore, 'readCommitment' | 'assetReadingHistory'>;
type Edit = Extract<YoursCommand, { action: 'rule.edit' | 'rule.mute' | 'rule.delete' | 'rule.replace_task' }>;
const changed = (message = 'This rule or its task changed. Review the saved values before continuing.') =>
  new RpcError('resource_changed', message, 409);

/** Bind a decision to this rule, its source and its current task, independently of sibling rules.
 * Recompute the reviewed version synchronously before dispatching any owner write. */
export const createAssetRuleEdits = (deps: YoursServiceDeps, rows: AssetOccurrenceStore, now: () => number,
  silences: (rule: AssetRule) => boolean) => {
  const inspect = (asset: Asset, receipts: readonly AssetOccurrence[], work: RuleWork) => {
    const occurrences = receipts.filter(row => !row.replaced);
    const timeZone = deps.timeZone?.() ?? 'UTC';
    const at = now();
    return (rule: AssetRule) => {
      // A disabled rule can still have a closed receipt for the date the owner is about to enable.
      const [timing] = assetRuleTimings({ ...asset, rules: [{ ...rule, enabled: true }] },
        { work, occurrences, commitments: true, now: at, timeZone });
      const clock = timing!.clock;
      const when = rule.when;
      const source = when.kind === 'condition' ? asset.observations[when.field] : when.kind === 'objective'
        ? asset.readings[when.field] : asset.dates[when.field];
      const receipts = occurrences.filter(row => row.rule_id === rule.id && row.trigger_kind === 'rule');
      const receipt = receipts.find(row => row.commitment_id && work.readCommitment(row.commitment_id)?.lifecycle_state === 'pending')
        ?? receipts.find(row => row.cycle === clock.cycle && !!row.commitment_id === (rule.reaction.occurrence === 'action'));
      const current = receipt?.commitment_id ? work.readCommitment(receipt.commitment_id) : null;
      const task = current && current.deleted_at == null ? { id: current.id, state: current.lifecycle_state } : undefined;
      const day = assetDateAt(at, timeZone);
      const replace = task?.state === 'cancelled' && receipt?.cycle === clock.cycle && current?.sync_state === 'live'
        && rule.enabled && rule.reaction.occurrence === 'action' && clock.active && !clock.expected && !clock.recovered && !clock.question
        && !receipt.question && (asset.status === 'active' || asset.status === 'lent')
        && !(rule.expiry_policy === 'strict_expire' && clock.due_on && clock.due_on <= day);
      const revision = learningDigest([asset.id, asset.created_at, asset.status, rule, source,
        when.kind === 'interval' && when.mileage ? asset.readings.odometer : null, receipt?.id, task,
        current?.promised_for_at, clock.due_on, clock.cycle, clock.active, clock.recovered, !!replace]);
      const review: YoursRuleReview = { rule_id: rule.id, revision, due_on: clock.due_on,
        ...(clock.estimated ? { estimated: true } : {}), ...(clock.question || source == null ? { needs_input: true } : {}),
        ...(task ? { task } : {}), ...(replace ? { can_replace: true } : {}) };
      return { review, clock };
    };
  };
  const snapshot = (asset: Asset, receipts: readonly AssetOccurrence[], work: RuleWork) => {
    const read = inspect(asset, receipts, work);
    return asset.rules.flatMap(rule => {
      try { return [read(rule).review]; }
      catch (error) {
        // An unavailable clock cannot authorize a write or take down the other rules.
        console.warn('[yours] Asset rule review unavailable', asset.id, rule.id, error);
        return [];
      }
    });
  };
  const prepare = (input: Edit) => {
    const asset = deps.work.readAssetEffective(input.asset_id);
    const rule = asset?.rules.find(row => row.id === input.rule_id);
    if (!asset || asset.deleted_at != null || !rule) throw changed('This rule was removed. An edit cannot add it back.');
    const read = inspect(asset, rows.byAsset(asset.id), deps.work);
    const { review, clock } = read(rule);
    const exact = input.expected_revision === review.revision;
    if (!exact && input.action !== 'rule.edit') throw changed();
    const pending = review.task?.state === 'pending';
    if (input.action === 'rule.replace_task') {
      if (!review.can_replace || !review.task) throw changed('This task is no longer available for replacement.');
      return { replace: () => deps.occurrences.replaceCancelledTask(asset, rule, clock, review.task!.id) };
    }
    if (input.action === 'rule.delete') {
      if (rule.consequence === 'floor' && input.confirm_floor_delete !== true) throw changed('Confirm removing this protected rule.');
      if (pending && input.confirm_task_cancel !== true) throw changed('Confirm cancelling the open task.');
      return { remove: true as const };
    }
    let next: AssetRule;
    if (input.action === 'rule.mute') {
      if (typeof input.muted !== 'boolean') throw new Error('Choose whether to mute this rule.');
      if (input.muted && rule.consequence === 'floor' && input.confirm_floor_mute !== true)
        throw changed('Confirm muting this protected rule.');
      next = { ...rule, muted: input.muted };
    } else {
      const prior = input.expected_rule;
      const delta = input.changes;
      if (!prior || prior.id !== rule.id || !delta || typeof delta !== 'object' || Array.isArray(delta)
        || Object.keys(delta).some(key => !YOURS_RULE_FIELDS.some(name => name === key))) throw changed();
      // A changed title and a changed schedule can coexist. Never merge a stale confirmation,
      // changed source, protection or lifecycle, nor competing changes to the same field.
      if (!exact && (input.confirm_floor_mute || input.confirm_task_cancel || prior.consequence !== rule.consequence
        || prior.enabled !== rule.enabled || read(prior).review.revision !== input.expected_revision
        || YOURS_RULE_FIELDS.some(key => Object.hasOwn(delta, key) && learningDigest(prior[key]) !== learningDigest(rule[key]))))
        throw changed();
      next = { ...rule, ...delta };
      if (pending && (!next.enabled || next.reaction.occurrence !== 'action' || learningDigest(rule.when) !== learningDigest(next.when))
        && input.confirm_task_cancel !== true) throw changed('Confirm the change to the open task.');
      if (!exact && (!next.enabled || next.consequence !== rule.consequence || next.reaction.occurrence !== rule.reaction.occurrence))
        throw changed();
    }
    validateAssetRule(next, asset);
    if (rule.consequence === 'floor' && rule.enabled && !rule.muted && silences(next) && input.confirm_floor_mute !== true)
      throw changed('Confirm stopping or lowering this protected rule.');
    return { next };
  };
  return { snapshot, prepare };
};
