import { RpcError, type Asset, type AssetAttributeReadingCommand, type ExecutionSource, type YoursCommand,
  type YoursCommandResult, type YoursSnapshot } from '@recued/contracts';
import type { AssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import { planAssetRule } from './asset-interval-cycle.js';
import { learningDigest } from './learning.js';
import type { YoursServiceDeps } from './yours-service.js';

type Copy = AssetAttributeReadingCommand;
type Check = Extract<YoursCommand, { action: 'asset.attribute_reading.resolve' }>;
type Preview = NonNullable<YoursSnapshot['attribute_reading_review']>;
type Outcome = NonNullable<YoursCommandResult['attribute_reading_resolution']>;
const changed = (message: string) => new RpcError('resource_changed', message, 409);
const validRequest = (id: string) => typeof id === 'string' && /^[a-zA-Z0-9:_-]{16,160}$/u.test(id);

export function createAttributeReadings(deps: YoursServiceDeps, rows: AssetOccurrenceStore, now: () => number) {
  const { db, work } = deps;
  // A field receipt can be superseded. Keep the outcome of this decision separately,
  // without retaining a second copy of the owner's note or the raw request ID.
  db.exec(`CREATE TABLE IF NOT EXISTS yours_attribute_readings (
    operation TEXT PRIMARY KEY, subject TEXT NOT NULL, intent TEXT, outcome TEXT NOT NULL
  )`);
  const request = (user: string, id: string, asset: Asset) => {
    if (!user || !validRequest(id)) throw new Error('A stable reading request is required.');
    const key = learningDigest([user, id]);
    const subject = learningDigest([asset.id, asset.created_at]);
    const prior = db.prepare('SELECT subject, intent, outcome FROM yours_attribute_readings WHERE operation=?').get(key) as
      { subject: string; intent: string | null; outcome: string } | undefined;
    if (prior && prior.subject !== subject) throw changed('This request belongs to a different asset.');
    return { prior, claim: (intent: string | null, outcome: Outcome) =>
      db.prepare('INSERT INTO yours_attribute_readings VALUES(?,?,?,?)').run(key, subject, intent, JSON.stringify(outcome)) };
  };

  const review = (input: Copy, asset: Asset | undefined, user?: string): Preview => {
    if (!user || !asset || asset.id !== input.id) throw changed('This asset is no longer available.');
    const { field, reading, request_id, review_revision: _revision, ...rest } = input;
    if (input.action !== 'asset.record_attribute_reading' || !validRequest(request_id) || JSON.stringify(input).length > 256000
      || typeof field !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/u.test(field) || ['constructor', 'prototype'].includes(field)
      || !Number.isFinite(reading?.value) || !Number.isSafeInteger(reading.as_of) || reading.as_of < 0
      || typeof reading.unit !== 'string' || !reading.unit.trim()) throw new Error('Review the reading and its observation time.');
    const rules = asset.rules.filter(({ when }) => when.kind === 'objective' ? when.field === field
      : when.kind === 'interval' && when.mileage && field === 'odometer');
    const history = work.assetReadingHistory(asset.id, field);
    const occupied = work.assetReadingAt(asset.id, field, reading.as_of)?.as_of === reading.as_of;
    const sample = { ...reading, evidence: [] };
    const next = { ...asset, readings: { ...asset.readings, [field]: sample } };
    const readings = [sample, ...history].sort((a, b) => b.as_of - a.as_of).slice(0, 100);
    const previous = rows.byAsset(asset.id).filter(row => !row.replaced && row.trigger_kind === 'rule');
    const tasks: Preview['tasks'] = [];
    const at = now();
    for (const rule of rules) {
      if (!rule.enabled || rule.reaction.occurrence !== 'action') continue;
      const occurrences = previous.filter(row => row.rule_id === rule.id);
      const { clock, effect } = planAssetRule({ asset: next, rule, occurrences, readings,
        readCommitment: work.readCommitment, now: at, timeZone: deps.timeZone?.() ?? 'UTC' });
      for (const row of occurrences) {
        const task = row.commitment_id && work.readCommitment(row.commitment_id);
        if (!task || task.lifecycle_state !== 'pending') continue;
        const stays = effect === 'hold' || (effect === 'apply' && row.cycle === clock.cycle);
        tasks.push({ rule_id: rule.id, title: task.statement, effect: stays ? 'stays' : 'closes' });
      }
      if (effect === 'apply' && (clock.active || clock.question)
        && !occurrences.some(row => row.commitment_id && row.cycle === clock.cycle))
        tasks.push({ rule_id: rule.id, title: clock.question ? 'Last done date needed · ' + rule.title : rule.title, effect: 'opens' });
    }
    const revision = learningDigest([user, request_id, rest, field, reading, asset.created_at, asset.name, asset.serial_number,
      asset.class_id, asset.sync_state, asset.status, asset.attributes[input.attribute], asset.field_sources['attributes.' + input.attribute],
      Object.hasOwn(asset.readings, field), asset.readings[field], asset.field_sources['readings.' + field], rules, tasks, occupied]);
    return { request_id, revision, occupied, tasks };
  };
  const record = async (input: Copy, owner: ExecutionSource, paired: boolean): Promise<YoursCommandResult> => {
    if (owner.channel !== 'user' || owner.actor !== 'user_self') throw new Error('Recording a reading requires the owner.');
    if (paired && !input.review_revision) throw changed('Reload the webclient and review this reading before saving.');
    const outcome: Outcome = { status: 'saved', field: input.field, reading: input.reading };
    const intent = learningDigest(input);
    const claimCopy = (asset: Asset, replay: boolean) => {
      const { prior, claim } = request(owner.user_id, input.request_id, asset);
      if (prior) {
        if (!prior.intent) throw changed('This save was stopped before it arrived.');
        if (prior.intent !== intent || !replay) throw changed('This request was already used or the reading changed. Check Reading history.');
        return;
      }
      if (input.review_revision !== undefined) {
        const check = review(input, asset, owner.user_id);
        if (check.occupied || check.revision !== input.review_revision)
          throw changed('The asset, reading or rule changed. Review the latest details before recording.');
      }
      claim(intent, outcome);
    };
    try { await deps.dispatchers.assetRecordAttributeReading(input, owner, claimCopy); }
    catch (error) {
      // The RPC boundary translates ordinary errors to bad_request. An event or
      // reconciliation failure after commit is an uncertain save, not a refusal.
      if (paired && !(error instanceof RpcError) && db.prepare('SELECT 1 FROM yours_attribute_readings WHERE operation=? AND intent=?')
        .get(learningDigest([owner.user_id, input.request_id]), intent))
        throw new RpcError('unavailable', 'Check the saved reading before trying again.', 503);
      throw error;
    }
    return { id: input.id, attribute_reading_resolution: outcome, message: 'Reading recorded. The original text is unchanged.' };
  };

  // Race the original save in the same database. A missing receipt becomes a
  // durable stop, so even a later delivery cannot turn "stopped" into "saved".
  const resolve = async (input: Check, user: string): Promise<YoursCommandResult> => {
    const outcome = db.transaction((): Outcome => {
      const asset = work.readAsset(input.id);
      if (!asset || asset.deleted_at != null || asset.created_at !== input.asset_created_at)
        throw changed('This asset is no longer available.');
      const { prior, claim } = request(user, input.request_id, asset);
      if (prior) return JSON.parse(prior.outcome) as Outcome;
      const stopped = { status: 'stopped' } as const;
      claim(null, stopped);
      return stopped;
    })();
    if (outcome.status === 'saved') await deps.occurrences.reconcileAsset(input.id);
    return { id: input.id, attribute_reading_resolution: outcome, message: outcome.status === 'saved'
      ? 'Reading recorded. The original text is unchanged.' : 'Save stopped. No reading was recorded.' };
  };
  return { review, record, resolve };
}
