import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';

export const RECIPIENT_CODE_MINUTES = 10;
export const RECIPIENT_SESSION_SECONDS = 15 * 60;

type RecipientPurpose = 'file-download' | 'procedure-acknowledgment';
const tablePrefix = (purpose: RecipientPurpose) =>
  purpose === 'file-download' ? 'reception_file_download' : 'reception_procedure_acknowledgment';
const recipientTables = (purpose: RecipientPurpose) => {
  const prefix = tablePrefix(purpose);
  return { link: prefix + '_link', code: prefix + '_code', session: prefix + '_session' };
};

export const ensureRecipientVerificationSchema = (db: Database.Database, purpose: RecipientPurpose): void => {
  const { link, code, session } = recipientTables(purpose);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${code} (
      link_id TEXT PRIMARY KEY REFERENCES ${link}(link_id) ON DELETE CASCADE,
      browser_hash BLOB NOT NULL,
      code_hash BLOB NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL,
      requested_at INTEGER NOT NULL,
      window_started_at INTEGER NOT NULL,
      requests INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ${session} (
      link_id TEXT NOT NULL REFERENCES ${link}(link_id) ON DELETE CASCADE,
      session_hash BLOB NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (link_id, session_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_${session.replace(/^reception_/, '')}_expiry ON ${session}(expires_at);
  `);
};

export interface ReceptionRecipient {
  email: string;
  sender: string;
  sender_identity: string;
}

export interface ReceptionRecipientMailer {
  senderIdentity(slug: string): string | null;
  sendCode(recipient: ReceptionRecipient, code: string, beforeDispatch: () => void): Promise<void>;
}

type Grant = { link_id: string; expires_at: number };
type CodeRow = {
  browser_hash: Buffer;
  code_hash: Buffer;
  expires_at: number;
  attempts: number;
  requested_at: number;
  window_started_at: number;
  requests: number;
};

const CODE_LIFETIME = RECIPIENT_CODE_MINUTES * 60_000;
const SEND_COOLDOWN = 60_000;
const SEND_WINDOW = 60 * 60_000;
const MAX_SENDS_PER_WINDOW = 5;
const MAX_CODE_ATTEMPTS = 5;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export const newRecipientBrowserToken = (): string => randomBytes(32).toString('base64url');
export const isRecipientBrowserToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

const recipientKey = (pepper: Buffer, purpose: RecipientPurpose): Buffer =>
  createHmac('sha256', pepper).update(`reception:${purpose}-recipient:v1`).digest();

export const sealReceptionRecipient = (id: string, recipient: ReceptionRecipient, pepper: Buffer,
  purpose: RecipientPurpose = 'file-download'): string => {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', recipientKey(pepper, purpose), iv);
  cipher.setAAD(Buffer.from(id));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(recipient), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
};

export const openReceptionRecipient = (id: string, sealed: string, pepper: Buffer,
  purpose: RecipientPurpose = 'file-download'): ReceptionRecipient => {
  const frame = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', recipientKey(pepper, purpose), frame.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(frame.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  const plaintext = Buffer.concat([decipher.update(frame.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8')) as ReceptionRecipient;
};

export const createReceptionRecipientAccess = (
  db: Database.Database, getPepper: () => Buffer, now: () => number, purpose: RecipientPurpose = 'file-download',
) => {
  const { link, code, session } = recipientTables(purpose);
  const digest = (pepper: Buffer, kind: 'browser' | 'code' | 'session', id: string, value: string): Buffer =>
    createHmac('sha256', pepper).update(`reception:${purpose}-${kind}:v1\0${id}\0${value}`).digest();
  const activeGrant = db.prepare(`SELECT 1 FROM ${link}
    WHERE link_id=? AND expires_at>? AND recipient_sealed IS NOT NULL${purpose === 'file-download' ? ' AND revoked_at IS NULL' : ''}`);
  const byLink = db.prepare<[string], CodeRow>(`SELECT * FROM ${code} WHERE link_id=?`);
  const issue = db.prepare(`INSERT INTO ${code}
    (link_id, browser_hash, code_hash, expires_at, attempts, requested_at, window_started_at, requests)
    VALUES (@link_id, @browser_hash, @code_hash, @expires_at, 0, @requested_at, @window_started_at, @requests)
    ON CONFLICT(link_id) DO UPDATE SET browser_hash=excluded.browser_hash, code_hash=excluded.code_hash,
      expires_at=excluded.expires_at, attempts=0, requested_at=excluded.requested_at,
      window_started_at=excluded.window_started_at, requests=excluded.requests`);
  const attempt = db.prepare(`UPDATE ${code} SET attempts=attempts+1 WHERE link_id=?`);
  const consume = db.prepare(`UPDATE ${code} SET expires_at=0 WHERE link_id=?`);
  const markVerified = db.prepare(`UPDATE ${link}
    SET recipient_verified_at=MAX(COALESCE(recipient_verified_at,@at),@at) WHERE link_id=@id`);
  const rememberSession = db.prepare(`INSERT INTO ${session} VALUES (?,?,?)`);
  const validSession = db.prepare(`SELECT 1 FROM ${session} WHERE link_id=? AND session_hash=? AND expires_at>?`);
  const pruneSessions = db.prepare(`DELETE FROM ${session} WHERE expires_at<=?`);

  const currentCode = (id: string, browser: string, pepper: Buffer): CodeRow | undefined => {
    const row = byLink.get(id);
    return row && row.expires_at > now() && row.attempts < MAX_CODE_ATTEMPTS
      && timingSafeEqual(row.browser_hash, digest(pepper, 'browser', id, browser)) ? row : undefined;
  };
  const codeDigest = (id: string, browser: string, code: string, pepper: Buffer): Buffer =>
    digest(pepper, 'code', id, `${browser}\0${code}`);

  return {
    // Reserve before invoking the mail provider so simultaneous requests share
    // the cooldown and rate limit, including ambiguous delivery failures.
    issue: db.transaction((grant: Grant, browser: string): { code: string } | { retryAfter: number } | undefined => {
      const at = now();
      if (!activeGrant.get(grant.link_id, at)) return undefined;
      const previous = byLink.get(grant.link_id);
      const inWindow = previous && previous.window_started_at + SEND_WINDOW > at ? previous : undefined;
      const retryAt = Math.max(previous ? previous.requested_at + SEND_COOLDOWN : 0,
        inWindow && inWindow.requests >= MAX_SENDS_PER_WINDOW ? inWindow.window_started_at + SEND_WINDOW : 0);
      if (retryAt > at) return { retryAfter: Math.ceil((retryAt - at) / 1000) };
      const pepper = getPepper();
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      issue.run({
        link_id: grant.link_id,
        browser_hash: digest(pepper, 'browser', grant.link_id, browser),
        code_hash: codeDigest(grant.link_id, browser, code, pepper),
        expires_at: Math.min(grant.expires_at, at + CODE_LIFETIME),
        requested_at: at,
        window_started_at: inWindow?.window_started_at ?? at,
        requests: (inWindow?.requests ?? 0) + 1,
      });
      return { code };
    }).immediate,
    waiting(id: string, browser: string): boolean {
      return !!currentCode(id, browser, getPepper());
    },
    canDispatch(id: string, browser: string, code: string): boolean {
      const pepper = getPepper();
      const row = currentCode(id, browser, pepper);
      return !!row && timingSafeEqual(row.code_hash, codeDigest(id, browser, code, pepper));
    },
    verify: db.transaction((grant: Grant, browser: string, code: string): { token: string; maxAge: number } | undefined => {
      const id = grant.link_id;
      const at = now();
      if (!activeGrant.get(id, at)) return undefined;
      const pepper = getPepper();
      const row = currentCode(id, browser, pepper);
      if (!row || !/^\d{6}$/.test(code)) return undefined;
      if (!timingSafeEqual(row.code_hash, codeDigest(id, browser, code, pepper))) {
        attempt.run(id);
        return undefined;
      }
      const expiresAt = Math.min(grant.expires_at, at + RECIPIENT_SESSION_SECONDS * 1000);
      if (expiresAt <= at) return undefined;
      const token = newRecipientBrowserToken();
      consume.run(id);
      pruneSessions.run(at);
      rememberSession.run(id, digest(pepper, 'session', id, token), expiresAt);
      markVerified.run({ id, at });
      return { token, maxAge: Math.ceil((expiresAt - at) / 1000) };
    }).immediate,
    authorized(id: string, token: string | undefined): boolean {
      return isRecipientBrowserToken(token) && !!validSession.get(id, digest(getPepper(), 'session', id, token), now());
    },
  };
};
