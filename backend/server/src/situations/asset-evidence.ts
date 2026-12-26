import { assetEvidenceReview, canonicalJSONStringify, RpcError, type AssetAddEvidenceCommand,
  type ExecutionSource, type YoursCommand, type YoursCommandResult } from '@recued/contracts';
import { LINK_TABLE } from '../storage/annotation-store.js';
import { learningDigest } from './learning.js';
import type { YoursServiceDeps } from './yours-service.js';

type Check = Extract<YoursCommand, { action: 'asset.evidence.resolve' }>;
type Outcome = NonNullable<YoursCommandResult['evidence_resolution']>;
const changed = (message: string) => new RpcError('resource_changed', message, 409);

export function createAssetEvidence(deps: YoursServiceDeps) {
  const { db, work } = deps;
  // Keep the immutable version reference, never another copy of the file or observation.
  db.exec(`CREATE TABLE IF NOT EXISTS yours_evidence_requests (
    operation TEXT PRIMARY KEY, subject TEXT NOT NULL, intent TEXT, outcome TEXT NOT NULL
  )`);
  const request = (user: string, id: string, created: number, requestId: string) => {
    if (!user || typeof requestId !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(requestId))
      throw new Error('A stable evidence request is required.');
    const asset = work.readAsset(id);
    if (!asset || asset.deleted_at != null || asset.id !== id || asset.created_at !== created)
      throw changed('This asset changed. Open it again before choosing evidence.');
    const operation = learningDigest([user, requestId]);
    const subject = learningDigest([id, created]);
    const read = () => {
      const row = db.prepare('SELECT subject, intent, outcome FROM yours_evidence_requests WHERE operation=?').get(operation) as
        { subject: string; intent: string | null; outcome: string } | undefined;
      if (row && row.subject !== subject) throw changed('This request belongs to a different asset.');
      return row && { intent: row.intent, outcome: JSON.parse(row.outcome) as Outcome };
    };
    const claim = (intent: string | null, outcome: Outcome) =>
      db.prepare('INSERT INTO yours_evidence_requests VALUES(?,?,?,?)').run(operation, subject, intent, JSON.stringify(outcome));
    return { read, claim };
  };
  const result = (id: string, outcome: Outcome): YoursCommandResult => ({ id, evidence_resolution: outcome,
    message: outcome.status === 'stopped' ? 'Save stopped. The evidence is unchanged.'
      : outcome.replaced ? 'Document evidence confirmed.' : 'Document evidence added.' });

  const save = async (input: AssetAddEvidenceCommand, owner: Extract<ExecutionSource, { channel: 'user' }>, paired: boolean): Promise<YoursCommandResult> => {
    if (!deps.annotations) throw new Error('File links are unavailable');
    const files = deps.fileEvidence;
    if (!files) throw new Error('File versions are unavailable');
    const { reviewed, request_id } = input;
    if ((paired || reviewed !== undefined || request_id !== undefined) && (!reviewed || !request_id))
      throw changed('Reload the webclient to review this evidence before saving.');
    const receipt = reviewed && request_id ? request(owner.user_id, input.id, reviewed.created_at, request_id) : undefined;
    const intent = receipt ? learningDigest(input) : null;
    const prior = receipt?.read();
    if (prior) {
      if (!prior.intent) throw changed('This save was stopped before it arrived.');
      if (prior.intent !== intent) throw changed('This request was already used. Check the saved evidence.');
      return result(input.id, prior.outcome);
    }
    let outcome: Outcome | undefined;
    try {
      await deps.dispatchers.assetAddEvidence(input, owner, assetId => {
        // Called inside addAssetEvidence's immediate transaction. A failed observation
        // comparison or history write also rolls back the hold and the receipt.
        const attachment = db.prepare(`SELECT to_id FROM ${LINK_TABLE} WHERE id=? AND from_collection='asset' AND from_id=? AND to_collection='file' AND role='attachment'`)
          .get(input.attachment_id, assetId) as { to_id: string } | undefined;
        const selected = input.evidence.id;
        if (!attachment || (input.replace_evidence ? files.rootId(attachment.to_id) : attachment.to_id) !== selected)
          throw changed('This file is no longer attached. Refresh and choose supporting evidence again.');
        if (input.replace_evidence && files.rootId(input.replace_evidence.id) !== selected)
          throw changed('Choose the current version of the same supporting file.');
        if (reviewed) {
          const asset = work.readAsset(assetId);
          if (!asset || assetId !== input.id || canonicalJSONStringify(assetEvidenceReview(asset, attachment.to_id)) !== canonicalJSONStringify(reviewed))
            throw changed('The asset or document details changed. Review the current details before saving evidence.');
          if (receipt?.read()) throw changed('Check the outcome of this save before trying again.');
        }
        const citation = files.retainEvidence(assetId, selected, input.selection_revision);
        outcome = { status: 'saved', version_id: citation.id, path: input.path,
          as_of: input.expected.value.as_of, replaced: !!input.replace_evidence };
        receipt?.claim(intent, outcome);
        return citation;
      });
    } catch (error) {
      // Notification or reconciliation can fail after the transaction commits.
      if (receipt && receipt.read()?.intent === intent)
        throw new RpcError('unavailable', 'Check the original save before choosing another file.', 503);
      throw error;
    }
    if (!outcome) throw new Error('The file version could not be confirmed.');
    return result(input.id, outcome);
  };

  const resolve = async (input: Check, user: string): Promise<YoursCommandResult> => {
    const outcome = db.transaction((): Outcome => {
      const { read, claim } = request(user, input.id, input.asset_created_at, input.request_id);
      const prior = read();
      if (prior) return prior.outcome;
      // Claim the missing request before reporting a stop. Late delivery cannot win afterwards.
      const stopped = { status: 'stopped' } as const;
      claim(null, stopped);
      return stopped;
    }).immediate();
    if (outcome.status === 'saved') await deps.occurrences.reconcileAsset(input.id);
    return result(input.id, outcome);
  };
  return { save, resolve };
}
