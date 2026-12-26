import {
  assetDateAt, RpcError, type Asset, type AssetReading, type AssetReadingCorrectionCheck, type AssetReadingCorrectionCommand,
  type AssetReadingCorrectionResult, type AssetReadingCorrectionReview, type AssetReadingCorrectionReviewRequest,
  type AssetReadingRuleImpact, type YoursCommandResult,
} from '@recued/contracts';
import type { AssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import { planAssetRule } from './asset-interval-cycle.js';
import { replacedTaskOutcome } from './asset-rule-timing.js';
import { learningDigest } from './learning.js';
import type { YoursServiceDeps } from './yours-service.js';

type Check = AssetReadingCorrectionCheck;
type Save = AssetReadingCorrectionCommand;
type Result = AssetReadingCorrectionResult;
type Receipt = { subject: string; intent: string | null; reconciled: number; restoring: number };
const changed = (message: string) => new RpcError('resource_changed', message, 409);
const sample = ({ as_of, value, unit }: AssetReading) => ({ as_of, value, unit });
const rulesFor = (asset: Asset, field: string) => asset.rules.filter(({ when, enabled }) => enabled &&
  (when.kind === 'objective' ? when.field === field : when.kind === 'interval' && field === 'odometer' && when.mileage));

type Dependencies = Pick<YoursServiceDeps, 'db' | 'work' | 'occurrences' | 'dispatchers' | 'timeZone'>;

export function createReadingCorrections(deps: Dependencies, rows: AssetOccurrenceStore, now: () => number) {
  const { db, work } = deps;
  const prepare = (input: AssetReadingCorrectionReviewRequest, at: number) => {
    const plan = work.readingCorrections.review(input);
    const { field } = input;
    const asset = work.readAsset(input.asset_id)!;
    const next = { ...asset, readings: { ...asset.readings, [field]: plan.current_after } };
    // The clock reads the newest 100 active samples. Removing one can bring
    // the 101st into scope, even when the current reading does not change.
    const readings = work.assetReadingHistory(asset.id, field, 101).filter(x => x.as_of !== plan.entry.reading.as_of);
    if (plan.entry.correction) readings.push(plan.entry.reading);
    readings.sort((a, b) => b.as_of - a.as_of);
    readings.splice(100);
    const rules = ['active', 'lent'].includes(asset.status) ? rulesFor(asset, field) : [];
    const prior = rows.byAsset(asset.id).filter(row => !row.replaced && row.trigger_kind === 'rule' && rules.some(rule => rule.id === row.rule_id));
    const timeZone = deps.timeZone?.() ?? 'UTC';
    const today = assetDateAt(at, timeZone);
    const impacts: AssetReadingRuleImpact[] = [];
    for (const rule of rules) {
      if (rule.reaction.occurrence !== 'action') continue;
      const occurrences = prior.filter(row => row.rule_id === rule.id);
      const { effect, clock } = planAssetRule({ asset: next, rule, readings, occurrences, readCommitment: work.readCommitment, now: at, timeZone });
      const { when } = rule;
      const current = plan.current_after;
      const previous = when.kind === 'objective' && current && current.unit === when.unit
        && readings.find(row => row.unit === current.unit && row.as_of < current.as_of);
      const target = when.kind === 'objective' ? { value: clock.objective_target ?? when.target, unit: when.unit, direction: when.direction }
        : clock.mileage?.target != null ? { value: clock.mileage.target, unit: clock.mileage.unit, direction: 'rising' as const } : undefined;
      const details = { ...(clock.due_on && { due_on: clock.due_on }), ...(clock.estimated && { estimated: true }),
        ...(target && { target }), ...(previous && { prior: sample(previous) }) };
      const count = impacts.length;
      for (const row of occurrences) {
        const task = row.commitment_id && work.readCommitment(row.commitment_id);
        if (!task || task.lifecycle_state !== 'pending') continue;
        const stays = effect === 'hold' || (effect === 'apply' && row.cycle === clock.cycle);
        const fulfills = effect === 'recover' || (effect === 'apply' && replacedTaskOutcome(rule, clock, row.cycle) === 'fulfilled');
        impacts.push({ ...details, title: task.statement, effect: stays ? 'stays' : fulfills ? 'fulfills' : 'cancels' });
      }
      if (effect === 'apply' && (clock.active || clock.question) && !occurrences.some(row => row.cycle === clock.cycle && row.commitment_id)) {
        impacts.push({ ...details, title: clock.question ? 'Last done date needed · ' + rule.title : rule.title, effect: 'opens' });
      }
      if (count === impacts.length) impacts.push({ ...details, title: rule.title, effect: 'none' });
    }
    const identity = { id: asset.id, name: asset.name, created_at: asset.created_at, ...(asset.serial_number && { serial_number: asset.serial_number }) };
    // Keep the curve in the selected unit. A trimmed current value can still
    // supply the rule's endpoint even when it is absent from stored history.
    const current = plan.current_after;
    const series = current && !readings.some(row => row.as_of === current.as_of) ? [current, ...readings] : readings;
    const samples = series.filter(row => row.unit === plan.entry.reading.unit).slice(0, 6).map(sample);
    const revision = learningDigest([plan.revision, identity, asset.status, asset.class_id, rules, prior, timeZone, today, impacts, samples]);
    const review: AssetReadingCorrectionReview = { ...plan, asset: identity, today, impacts, samples, revision };
    return { review, base: plan.revision };
  };

  const lookup = (input: Check | Save, user: string) => {
    if (!user || typeof input.request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(input.request_id)
      || typeof input.asset_id !== 'string' || !input.asset_id || input.asset_id.length > 1024
      || typeof input.field !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/u.test(input.field))
      throw new RpcError('bad_request', 'Choose a reading and a valid request.', 400);
    const asset = work.readAsset(input.asset_id);
    if (!asset || asset.deleted_at != null || asset.sync_state === 'tombstoned' || !Object.hasOwn(asset.readings, input.field)
      || (input.action === 'asset.reading.resolve' && asset.created_at !== input.asset_created_at))
      throw changed('Reopen this item to check the reading.');
    const operation = learningDigest([user, input.request_id]);
    const subject = learningDigest([asset.id, asset.created_at, input.field]);
    const receipt = db.prepare('SELECT * FROM asset_reading_request WHERE operation=?').get(operation) as Receipt | undefined;
    if (receipt && receipt.subject !== subject) throw changed('This request belongs to another reading.');
    const claim = (intent: string | null, restoring = false) =>
      db.prepare('INSERT INTO asset_reading_request(operation,asset_id,subject,intent,restoring) VALUES(?,?,?,?,?)')
        .run(operation, asset.id, subject, intent, Number(restoring));
    return { receipt, asset, operation, claim };
  };
  // Keep only a request fingerprint. The original correction and its restoration
  // remain the authority, including when the owner has pruned older readings.
  const result = (input: Check | Save, user: string): YoursCommandResult => {
    const { receipt, asset } = lookup(input, user);
    const { request_id, asset_id, field } = input;
    let state: Result['state'] = 'stopped';
    let reading: Result['sample'];
    if (receipt?.intent) {
      const mark = db.prepare(`SELECT c.value,c.restored_at, EXISTS(
        SELECT 1 FROM asset_reading_correction m WHERE m.asset_id=c.asset_id AND m.field=c.field
        AND m.as_of=c.as_of AND m.sample_key=c.sample_key AND m.restored_at IS NULL AND m.id<>c.id) AS marked_again
        FROM asset_reading_correction c WHERE c.asset_id=? AND c.field=? AND ${receipt.restoring ? 'c.restore_request_id' : 'c.id'}=?`)
        .get(asset_id, field, request_id) as { value: string; restored_at: number | null; marked_again: number } | undefined;
      if (mark) reading = sample(JSON.parse(mark.value) as AssetReading);
      state = !mark ? 'unavailable' : mark.marked_again ? 'later_incorrect' : receipt.restoring ? 'restored'
        : mark.restored_at !== null ? 'later_restored' : 'incorrect';
    }
    const messages = {
      stopped: 'Request stopped. This request can no longer change the reading.',
      unavailable: 'The change was saved. Its history is no longer available.',
      later_incorrect: 'This reading was marked incorrect again after being restored.',
      later_restored: 'This reading was restored after being marked incorrect.',
      incorrect: 'Reading marked incorrect.', restored: 'Reading restored.',
    };
    const relevant = rulesFor(asset, field);
    const open_tasks = rows.byAsset(asset_id).flatMap(row => {
      if (row.replaced || !row.commitment_id || !relevant.some(rule => rule.id === row.rule_id)) return [];
      const task = work.readCommitment(row.commitment_id);
      return task?.lifecycle_state === 'pending' ? [task.statement] : [];
    });
    const uncertain = !!receipt?.intent && !receipt.reconciled;
    return { id: asset_id, message: messages[state] + (uncertain ? ' Changes in Due could not be confirmed.' : ''),
      reading_correction: { request_id, asset_id, asset_created_at: asset.created_at, field, state, open_tasks, ...(reading && { sample: reading }),
        ...(uncertain && { tasks_unconfirmed: true as const }) } };
  };
  // The decision and the stop-before-delivery check take the same SQLite write lock.
  const resolve = db.transaction((input: Check, user: string) => {
    const { receipt, claim } = lookup(input, user);
    if (!receipt) claim(null);
    return result(input, user);
  });
  const commit = db.transaction((input: Save, user: string, at: number) => {
    const { receipt, operation, claim } = lookup(input, user);
    const intent = learningDigest([input.target, input.review_revision]);
    if (receipt) {
      if (!receipt.intent) throw changed('This request was stopped. Review the reading again.');
      if (receipt.intent !== intent) throw changed('This request was already used for a different change.');
      return;
    }
    const { review, base } = prepare(input, at);
    if (input.review_revision !== review.revision) throw changed('The reading, equipment or its rules changed. Review the change again.');
    const written = work.readingCorrections.apply({ ...input, review_revision: base }, at);
    if (!written) throw changed('This correction was already recorded. Reload the history.');
    claim(intent, !!review.entry.correction);
    return { written, operation };
  });
  return {
    review: db.transaction((input: AssetReadingCorrectionReviewRequest) => prepare(input, now()).review).deferred,
    resolve: resolve.immediate,
    async apply(input: Save, user: string) {
      const saved = commit.immediate(input, user, now());
      if (saved) {
        const { written, operation } = saved;
        try {
          deps.dispatchers.ruleAssetWritten(written.after, written.before);
          await deps.occurrences.reconcileAsset(written.after.id);
          db.prepare('UPDATE asset_reading_request SET reconciled=1 WHERE operation=?').run(operation);
        } catch (error) {
          console.warn('[assets] reading correction clock reconcile failed; the minute service will retry', error);
        }
      }
      return result(input, user);
    },
  };
}
