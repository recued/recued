/** D-413 slice 5 — `retention_days` is retired for mail (§3.6): nothing deletes mail by age since D-403, so nothing
 *  reads it. Enrolment takes it from an older caller and stores nothing; a row that holds one keeps it, unread.
 */
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

import { createInstanceStore } from '../../instance-store.js';
import { buildMailCollectionConfig } from '../compose.js';
import { handleMailEnrollImap, type MailEnrollDeps } from '../enroll.js';

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);

const enroller = () => {
  const instances = createInstanceStore({ db: new Database(':memory:') });
  const data = new Map<string, string>();
  const deps: MailEnrollDeps = {
    instances,
    accountStore: { async get(k) { return data.get(k) ?? null; }, async set(k, v) { data.set(k, v); }, async delete(k) { data.delete(k); } },
    now: () => NOW,
  };
  const enroll = (name: string, extra: Record<string, unknown> = {}) => handleMailEnrollImap(deps, {
    name, host: 'imap.example.com', port: 993, secure: true, username: 'me@example.com', password: 'secret', folders: ['INBOX'], ...extra,
  } as never);
  const config = (name: string) => instances.get('mail', name)!.config as Record<string, unknown>;
  return { enroll, config };
};

describe('D-413 slice 5 — retention_days is retired for mail', () => {
  it('enrolment takes it from an older caller and stores nothing, even a value it once refused', async () => {
    const e = enroller();
    await e.enroll('kept', { retention_days: 30 });
    await e.enroll('odd', { retention_days: -5 });
    expect(e.config('kept')).not.toHaveProperty('retention_days');
    expect(e.config('odd')).not.toHaveProperty('retention_days');
  });

  it('ruling 7 — quota_bytes too: enrolment stores none, and nothing limits a mailbox but the disk', async () => {
    const e = enroller();
    await e.enroll('sized', { quota_bytes: 512 * 1024 * 1024 });
    expect(e.config('sized')).not.toHaveProperty('quota_bytes');
    expect(buildMailCollectionConfig({ config: { quota_bytes: 1024 } } as never)).not.toHaveProperty('quota_bytes');
  });

  it('a mailbox built from a row that holds one has none', () => {
    const config = buildMailCollectionConfig({ config: { retention_days: 30, backfill_days: 90 } } as never);
    expect(config).not.toHaveProperty('retention_days');
    expect(config.backfill_days).toBe(90);
  });
});
