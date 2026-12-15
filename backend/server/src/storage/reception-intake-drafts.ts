import { createHash, createHmac, hkdfSync } from 'node:crypto';
import type Database from 'better-sqlite3';
import { decodeCiphertext, decrypt, encodeCiphertext, encrypt } from '@recued/crypto';

export const INTAKE_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_DRAFTS = 512;

export interface IntakeDraftItemRow {
  readonly description: string;
  readonly quantity: string;
}

export interface IntakeDraftAnswers {
  visitor_email: string;
  fields: Record<string, string>;
  item_rows?: Record<string, readonly IntakeDraftItemRow[]>;
}

export interface IntakeDraftRef {
  draft_id: string;
  endpoint_id: string;
  binding: string;
  revision: number;
  expires_at: number;
  saved_nonce: string;
}

type DraftRow = IntakeDraftRef & { ciphertext: string };
type DraftSaveResult = { kind: 'saved'; ref: IntakeDraftRef } | { kind: 'stale' | 'full' };

export const intakeDraftHash = (token: string): string => createHash('sha256').update(token).digest('hex');
export const makeIntakeDraftToken = (pepper: Buffer, endpointId: string, nonce: string): string =>
  createHmac('sha256', pepper).update(JSON.stringify(['intake-draft-v1', endpointId, nonce])).digest('base64url');

/** Drafts live outside submissions and their inbox/event readers. */
export const createIntakeDraftStore = (db: Database.Database, formKey: () => Uint8Array) => {
  db.exec(`CREATE TABLE IF NOT EXISTS reception_intake_draft (
    draft_id TEXT PRIMARY KEY, endpoint_id TEXT NOT NULL, binding TEXT NOT NULL,
    revision INTEGER NOT NULL, expires_at INTEGER NOT NULL, saved_nonce TEXT NOT NULL, ciphertext TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS reception_intake_draft_expiry ON reception_intake_draft(expires_at);`);

  const get = db.prepare('SELECT * FROM reception_intake_draft WHERE draft_id=? AND endpoint_id=? AND binding=? AND expires_at>?');
  const insert = db.prepare(`INSERT INTO reception_intake_draft
    (draft_id,endpoint_id,binding,revision,expires_at,saved_nonce,ciphertext)
    VALUES(@draft_id,@endpoint_id,@binding,@revision,@expires_at,@saved_nonce,@ciphertext)`);
  const update = db.prepare(`UPDATE reception_intake_draft
    SET revision=@revision, expires_at=@expires_at, saved_nonce=@saved_nonce, ciphertext=@ciphertext
    WHERE draft_id=@draft_id AND endpoint_id=@endpoint_id AND binding=@binding AND revision=@previous`);
  const remove = db.prepare('DELETE FROM reception_intake_draft WHERE draft_id=? AND endpoint_id=? AND binding=? AND revision=?');
  const expired = db.prepare('DELETE FROM reception_intake_draft WHERE expires_at<=?');
  const count = db.prepare('SELECT count(*) AS n FROM reception_intake_draft');
  const key = (): Uint8Array => new Uint8Array(hkdfSync(
    'sha256', formKey(), Buffer.alloc(0), 'recued/v1/reception/intake_draft', 32,
  ));
  const aad = (ref: IntakeDraftRef) => Buffer.from(JSON.stringify([
    'recued/v1/reception/intake_draft', ref.draft_id, ref.endpoint_id, ref.binding,
    ref.revision, ref.expires_at, ref.saved_nonce,
  ]), 'utf8');
  const find = (draftId: string, endpointId: string, binding: string, now: number): IntakeDraftRef | null => {
    const row = get.get(draftId, endpointId, binding, now) as DraftRow | undefined;
    if (!row) return null;
    const { ciphertext: _ciphertext, ...ref } = row;
    return ref;
  };
  const isCurrent = (ref: IntakeDraftRef, now: number): boolean =>
    find(ref.draft_id, ref.endpoint_id, ref.binding, now)?.revision === ref.revision;
  const prune = (now: number) => expired.run(now).changes;
  const write = db.transaction((row: DraftRow, previous: number | undefined, now: () => number,
    authorize: () => boolean, nonceCurrent: () => boolean): DraftSaveResult => {
    if (!authorize()) return { kind: 'stale' };
    const at = now();
    const current = find(row.draft_id, row.endpoint_id, row.binding, at);
    if (current?.saved_nonce === row.saved_nonce) return { kind: 'saved', ref: current };
    if (!nonceCurrent() || current?.revision !== previous || row.expires_at <= at) return { kind: 'stale' };
    if (previous === undefined) {
      prune(at);
      if ((count.get() as { n: number }).n >= MAX_ACTIVE_DRAFTS) return { kind: 'full' };
      insert.run(row);
    } else {
      update.run({ ...row, previous });
    }
    const { ciphertext: _ciphertext, ...ref } = row;
    return { kind: 'saved', ref };
  });

  return {
    find, isCurrent, prune,
    async load(ref: IntakeDraftRef, now: number): Promise<IntakeDraftAnswers | null> {
      const row = get.get(ref.draft_id, ref.endpoint_id, ref.binding, now) as DraftRow | undefined;
      if (!row || row.revision !== ref.revision) return null;
      const plain = await decrypt(key(), decodeCiphertext(row.ciphertext), aad(row));
      return JSON.parse(Buffer.from(plain).toString('utf8')) as IntakeDraftAnswers;
    },
    async save(ref: Omit<IntakeDraftRef, 'revision'>, previous: number | undefined, answers: IntakeDraftAnswers,
      now: () => number, authorize: () => boolean, nonceCurrent: () => boolean): Promise<DraftSaveResult> {
      const next = { ...ref, revision: (previous ?? 0) + 1 };
      const ciphertext = encodeCiphertext(await encrypt(key(), Buffer.from(JSON.stringify(answers), 'utf8'), aad(next)));
      return write.immediate({ ...next, ciphertext }, previous, now, authorize, nonceCurrent);
    },
    /** Join the normal submission insert, including the attachment transaction. */
    submit<T extends object>(ref: IntakeDraftRef, insertSubmission: () => T): T {
      return db.transaction(() => {
        const result = insertSubmission();
        if ('row' in result) remove.run(ref.draft_id, ref.endpoint_id, ref.binding, ref.revision);
        return result;
      }).immediate();
    },
  };
};

export type IntakeDraftStore = ReturnType<typeof createIntakeDraftStore>;
