/** D-413: a sign-in that a busy server declines is not a refused password. imapflow flags every sign-in that was not
 *  let through (`authenticationFailed`), and the IMAP provider trusted that flag alone. So a `NO [UNAVAILABLE]` answer,
 *  or a session the server ended before the sign-in ("Already logged out", seen live on 2026-12-05 against Yandex),
 *  read as a wrong password: the mailbox asked to be signed in again, and a start was never tried again, so live sync
 *  stayed off until a restart.
 *
 *  Stock imapflow runs against the loopback fixture (`startImapFixture`), whose `declineSignIns` answers the way such a
 *  server does. Every error here is imapflow's own, not a hand-built double. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createWarehouseEventBus } from '@recued/warehouse-events';

import { startImapFixture, type ImapFixture } from '../../../__tests__/helpers/imap-fixture.js';
import { createBlobStore } from '../../../storage/blob-store.js';
import { createInstanceStore } from '../../instance-store.js';
import { createImapProvider, type ImapProviderConfig } from '../imap-provider.js';
import { createMailCollection } from '../mail-collection.js';
import type { MailSyncOutcome } from '../provider.js';

let fixture: ImapFixture;
let db: Database.Database;
let blobsDir: string;

beforeEach(async () => {
  fixture = await startImapFixture();
  db = new Database(':memory:');
  blobsDir = mkdtempSync(join(tmpdir(), 'd413-busy-sign-in-'));
});

afterEach(async () => {
  await fixture.close();
  db.close();
  rmSync(blobsDir, { recursive: true, force: true });
});

const config = (password = 'bench-imap-password'): ImapProviderConfig => ({
  host: '127.0.0.1',
  port: fixture.port,
  secure: false,
  username: 'bench',
  password,
  folders: ['INBOX'],
});

const signIns = (): number => fixture.status().events.filter((event) => event.command === 'AUTHENTICATE').length;

/** A start's sign-in, failed as the fixture is told to fail it: imapflow's error, and the outcome the provider
 *  reported for it. */
const failedStart = async (decline: string | null, password?: string): Promise<{ err: unknown; outcomes: MailSyncOutcome[] }> => {
  if (decline !== null) fixture.declineSignIns(decline);
  const provider = createImapProvider({ slug: 'work', config: () => config(password) });
  const outcomes: MailSyncOutcome[] = [];
  provider.onSyncOutcome!((outcome) => { outcomes.push(outcome); });
  let err: unknown = null;
  try {
    await provider.connect();
  } catch (caught) {
    err = caught;
  } finally {
    await provider.close();
  }
  return { err, outcomes };
};

describe('an IMAP sign-in the server cannot serve now (D-413)', () => {
  it.each([
    'NO [UNAVAILABLE] Temporary System Error',
    'NO [SERVERBUG] Internal error',
    'NO [LIMIT] Too many connections',
    'NO [INUSE] Mailbox in use',
  ])('%s: transient, though imapflow flags it as a failed sign-in', async (decline) => {
    const { err, outcomes } = await failedStart(decline);
    expect(err).toMatchObject({ authenticationFailed: true });
    expect(outcomes).toEqual([expect.objectContaining({ phase: 'reconnect', ok: false, failure: 'transient' })]);
  });

  it('a session the server ended before the sign-in: transient', async () => {
    const { err, outcomes } = await failedStart('bye');
    // imapflow's own text, which `IMAPFLOW_SESSION_ENDED` matches: should an imapflow update change it, this fails.
    expect(err).toMatchObject({ authenticationFailed: true, message: 'Already logged out' });
    expect(signIns()).toBe(0);
    expect(outcomes).toEqual([expect.objectContaining({ phase: 'reconnect', ok: false, failure: 'transient' })]);
  });

  it.each([
    ['a wrong password (NO [AUTHENTICATIONFAILED])', null, 'not-the-password'],
    ['a NO with no code', 'NO LOGIN failed', undefined],
    ['NO [ALERT], which Gmail also gives for "log in via your web browser"', 'NO [ALERT] Please log in via your web browser', undefined],
    ['NO [EXPIRED]', 'NO [EXPIRED] Your password has expired', undefined],
    ['NO [CONTACTADMIN]', 'NO [CONTACTADMIN] Your account is disabled', undefined],
  ] as const)('%s: still a refusal, which needs the owner', async (_name, decline, password) => {
    const { err, outcomes } = await failedStart(decline, password);
    expect(err).toMatchObject({ authenticationFailed: true });
    expect(outcomes).toEqual([expect.objectContaining({ phase: 'reconnect', ok: false, failure: 'auth' })]);
  });

  it('a start the server could not serve is tried again: the mailbox runs, never asked to be signed in again', async () => {
    const instances = createInstanceStore({ db });
    instances.upsert({
      platform: 'mail', slug: 'work', adapter_type: 'imap',
      config: {}, caps: {} as never, auth_state: 'healthy', last_synced_at: null,
    });
    instances.markBackfillComplete('mail', 'work');
    fixture.declineSignIns('NO [UNAVAILABLE] Temporary System Error');
    const collection = createMailCollection({
      db,
      blobs: createBlobStore(blobsDir),
      gate: { addUsed: () => {}, getUsed: () => 0 } as never,
      bus: createWarehouseEventBus(),
      slug: 'work',
      provider: createImapProvider({ slug: 'work', config: () => config() }),
      config: () => ({ backfill_days: 30 }),
      instances,
      firstScanRetryMs: 100,
    });
    try {
      await expect(collection.sync.start()).rejects.toMatchObject({ authenticationFailed: true });
      expect(instances.get('mail', 'work')?.auth_state).toBe('degraded');
      // Tried again: it signs in, opens its folder for live sync, catches up, and is healthy again. (Stock imapflow
      // only enters IDLE after 15 s of quiet, so that is not what is waited for.)
      await expect.poll(() => instances.get('mail', 'work')?.auth_state, { timeout: 5_000, interval: 25 }).toBe('healthy');
      expect(signIns()).toBe(2);
      expect(fixture.status().events.map((event) => event.command)).toContain('SELECT');
    } finally {
      await collection.close();
    }
  });

  it('a backfill reader the server declined signs in once, not once for each email', async () => {
    const uid = fixture.append([
      'From: client@fixture.test', 'To: bench@fixture.test', 'Subject: Hello',
      'Message-ID: <busy@fixture.test>', 'Date: Sat, 05 Dec 2026 10:00:00 +0000', '', 'Body', '',
    ].join('\r\n'));
    fixture.declineSignIns('NO [UNAVAILABLE] Temporary System Error', 5);
    const provider = createImapProvider({ slug: 'work', config: () => config() });
    const reader = provider.openMessageReader!();
    try {
      for (let read = 0; read < 3; read += 1) {
        await expect(reader.fetchMessage(`${uid}@INBOX`)).rejects.toMatchObject({ authenticationFailed: true });
      }
      expect(signIns()).toBe(1);
    } finally {
      await reader.close();
      await provider.close();
    }
  });
});
