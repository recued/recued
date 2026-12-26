import { assetObservationBasis, observationTimeConflicts, RpcError, type Asset, type AssetPatch, type YoursAssetObservation } from '@recued/contracts';
import type { AssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import { learningDigest } from './learning.js';
import type { YoursServiceDeps } from './yours-service.js';

const changed = (message: string) => new RpcError('resource_changed', message, 409);

// Only the one typed sample belongs to this command. In particular it cannot
// edit another field, copy evidence, or supply an owner's identity.
const sample = (input: YoursAssetObservation) => {
  const { group, field } = input.expected ?? {};
  if (input.action !== 'asset.observation.record' || typeof input.id !== 'string'
    || typeof input.request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(input.request_id)
    || typeof field !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/u.test(field)
    || ['constructor', 'prototype', '__proto__'].includes(field) || JSON.stringify(input).length > 256000)
    throw new Error('Invalid observation request.');
  const reading = group === 'readings' && input.patch?.readings?.[field];
  const condition = group === 'observations' && input.patch?.observations?.[field];
  const patch: AssetPatch | undefined = reading
    ? { readings: { [field]: { value: reading.value, unit: reading.unit, as_of: reading.as_of, evidence: [] } } }
    : condition ? { observations: { [field]: { active: condition.active, certainty: condition.certainty,
      source: 'owner', as_of: condition.as_of, evidence: [] } } } : undefined;
  const value = reading || condition;
  if (!patch || !value || !Number.isSafeInteger(value.as_of) || value.as_of < 0
    || learningDigest(patch) !== learningDigest(input.patch)) throw new Error('Record one reading or condition at a time.');
  return { group, field, patch, at: value.as_of };
};

export const createAssetObservations = (deps: YoursServiceDeps, rows: AssetOccurrenceStore, now: () => number) => {
  const { db, work } = deps;
  db.exec('CREATE TABLE IF NOT EXISTS yours_asset_observations (operation TEXT PRIMARY KEY, change_hash TEXT NOT NULL)');
  const receipt = (input: YoursAssetObservation, user: string) => {
    const key = learningDigest([user, input.request_id]);
    const hash = learningDigest([input.id, input.expected, input.patch]);
    const prior = db.prepare('SELECT change_hash FROM yours_asset_observations WHERE operation=?').get(key) as { change_hash: string } | undefined;
    if (prior && prior.change_hash !== hash) throw changed('This save belongs to a different observation.');
    return { saved: !!prior, record: () => db.prepare('INSERT INTO yours_asset_observations VALUES(?,?)').run(key, hash) };
  };
  const occupied = (id: string, { group, field, at }: ReturnType<typeof sample>) => {
    const reading = group === 'readings' && work.assetReadingAt(id, field, at);
    return reading && reading.as_of === at ? reading : undefined;
  };
  const check = (input: YoursAssetObservation, asset: Asset | undefined, user?: string) => {
    if (!user || !asset || asset.id !== input.id) throw changed('This asset is no longer available.');
    const entry = sample(input);
    const reading = occupied(asset.id, entry);
    return { request_id: input.request_id, saved: receipt(input, user).saved, ...(reading ? { occupied: reading } : {}) };
  };
  const record = async (input: YoursAssetObservation, user: string) => {
    const entry = sample(input);
    const { id } = input;
    const written = db.transaction(() => {
      const operation = receipt(input, user);
      if (operation.saved) return;
      const before = work.readAsset(id);
      if (!before || before.deleted_at != null || before.sync_state !== 'live') throw changed('This asset is no longer available.');
      const source = work.getSource(before.source_id);
      if (source?.source_kind !== 'builtin' || !source.write_capable) throw new Error('This source cannot record observations.');
      const tasks = rows.byAsset(id).flatMap(row => {
        const task = row.commitment_id && work.readCommitment(row.commitment_id);
        return task && task.lifecycle_state === 'pending' ? [{ id: row.id, rule_id: row.rule_id, title: task.statement }] : [];
      });
      const current = assetObservationBasis(before, entry.group, entry.field, tasks);
      if (learningDigest(input.expected) !== learningDigest(current)) throw changed('Review the latest observation and any open tasks.');
      const time = now();
      if (entry.at > time) throw new Error('Choose an observation time that has already happened.');
      if (occupied(id, entry)) throw changed('A reading already exists at this time. Check Reading history.');
      if (observationTimeConflicts(current.value, entry.at, entry.patch.observations?.[entry.field]?.certainty === 'confirmed', time))
        throw changed('Check the time against the latest observation.');
      const after = work.writeAsset({ ...entry.patch, id, source_id: before.source_id, source: { kind: 'owner', ref: `owner:${user}` } }, time, { strict: true });
      operation.record();
      return { before, after };
    })();
    if (!written) return { id, message: 'This observation was already saved. Showing the latest details.' };
    deps.dispatchers.ruleAssetWritten(written.after, written.before);
    try {
      if (written.after.status === 'active' || written.after.status === 'lent') await deps.occurrences.reconcileAsset(id);
      else await deps.occurrences.retireAsset(id);
    } catch (error) {
      console.warn('[assets] saved observation awaits clock reconciliation', error);
      return { id, message: 'Observation saved. Task changes are still pending.' };
    }
    return { id, message: entry.group === 'readings' ? 'Reading recorded.' : 'Condition recorded.' };
  };
  return { record, check };
};
