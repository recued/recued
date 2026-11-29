/** D-403 (D-403) — Server ▸ Storage: what takes space, and the owner's purge.
 *
 *  The panel's DOM is driven in real Chrome (the verify harness and `scripts/drives/d-403-storage-live.mjs`);
 *  here, the cutoff a choice means, and the composition seam: a panel that renders when handed callers
 *  proves nothing about whether anything hands it them. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STORAGE_PURGE_MIN_AGE_MS } from '@recued/contracts';
import {
  CALENDAR_COPIES_PURGE_NOTE, FILES_COPIES_PURGE_NOTE, MAIL_COPIES_PURGE_NOTE, storageDiskWords, storageGrowingWords, storagePreviewWords,
  storagePurgeCutoff, storageReceiptWords,
} from '../settings/storage-space-panel-mount.js';
import { SERVER_SUBTAB_LABELS } from '../settings/bootstrap-settings-route.js';

describe('D-403 — the cutoff a choice means', () => {
  // Noon on Nov 17, 2026, in the test machine's own zone: the cutoff is local midnight, months back.
  const now = new Date(2026, 10, 17, 12, 0, 0).getTime();

  it('is midnight that many calendar months back', () => {
    expect(storagePurgeCutoff('3', '', now)).toBe(new Date(2026, 7, 17).getTime());
    expect(storagePurgeCutoff('6', '', now)).toBe(new Date(2026, 4, 17).getTime());
    expect(storagePurgeCutoff('12', '', now)).toBe(new Date(2025, 10, 17).getTime());
  });

  it('is the chosen day\'s midnight, and nothing for a date that is not one', () => {
    expect(storagePurgeCutoff('date', '2026-03-02', now)).toBe(new Date(2026, 2, 2).getTime());
    expect(storagePurgeCutoff('date', '', now)).toBeUndefined();
    expect(storagePurgeCutoff('date', 'March 2', now)).toBeUndefined();
  });

  it('never reaches into the last day, which the server keeps', () => {
    for (const choice of ['3', '6', '12'] as const) {
      expect(storagePurgeCutoff(choice, '', now)! <= now - STORAGE_PURGE_MIN_AGE_MS, choice).toBe(true);
    }
  });
});

// D-403 (2026-11-27) — the owner's copies take what the disk allows; near or at the floor the panel
// says so, and names the kind that grew most (slice 6).
describe('D-403 — the disk line and the kind that grew', () => {
  const GB = 1024 ** 3;

  it('is plain while there is room, and a warning near the floor and at it', () => {
    expect(storageDiskWords({ level: 'ok', free_bytes: 48 * GB, floor_bytes: 2 * GB }))
      .toBe('The disk has 48.00 GB free. Mail and calendar copies take what the disk allows, keeping 2.00 GB free.');
    expect(storageDiskWords({ level: 'low', free_bytes: 3 * GB, floor_bytes: 2 * GB }))
      .toBe('The disk is nearly full: 3.00 GB free. Recued keeps 2.00 GB free; at that point new mail and calendar copies wait for room.');
    expect(storageDiskWords({ level: 'full', free_bytes: 2 * GB, floor_bytes: 2 * GB }))
      .toBe('The disk is full for Recued: 2.00 GB free, at the 2.00 GB it keeps free. New mail and calendar copies are waiting for room. Nothing has been deleted.');
  });

  it('never invents a figure for a disk the server could not measure', () => {
    expect(storageDiskWords({ level: 'ok', floor_bytes: 2 * GB }))
      .toBe('Mail and calendar copies take what the disk allows, keeping 2.00 GB free.');
  });

  it('names the kind that grew most only when the disk is short', () => {
    const growing = { kind: 'mail:work', label: 'Mail copies · work', added_bytes_30d: 1.5 * GB };
    expect(storageGrowingWords({ disk: { level: 'low', free_bytes: 3 * GB, floor_bytes: 2 * GB }, growing }))
      .toBe('Mail copies · work grew most in the last 30 days (+1.50 GB).');
    expect(storageGrowingWords({ disk: { level: 'ok', free_bytes: 48 * GB, floor_bytes: 2 * GB }, growing })).toBeUndefined();
    // An older server sends neither: nothing to say.
    expect(storageGrowingWords({ growing })).toBeUndefined();
  });
});

describe('D-403 slice 4 — a preview in words', () => {
  const NOON = Date.UTC(2026, 5, 15, 12);
  const DAY = 86_400_000;
  const calendar = { kind: 'calendar:team', item_words: 'events', purge: { by: 'ended' as const } };

  it("a calendar's preview counts by when its events ended, says what stays and why, and that the events stay in the calendar", () => {
    const words = storagePreviewWords(calendar, { items: 2, bytes: 2_048, oldest_at: NOON - 100 * DAY, newest_at: NOON, kept: 1 });
    expect(words).toMatch(/^2 events ended from \w{3} \d{1,2}, 2026 to Jun 15, 2026, about 2 KB\. Nothing is deleted yet\. /u);
    expect(words).toContain('1 event from before then stays: it stands for a whole series, which may still be running.');
    expect(words.endsWith(CALENDAR_COPIES_PURGE_NOTE)).toBe(true);
  });

  it("a mailbox's says the mail stays in the mailbox; a kind that is not a copy says neither", () => {
    expect(storagePreviewWords({ kind: 'mail:work', item_words: 'messages', purge: { by: 'received' } },
      { items: 3, oldest_at: NOON, newest_at: NOON })).toBe(`3 messages received on Jun 15, 2026. Nothing is deleted yet. ${MAIL_COPIES_PURGE_NOTE}`);
    expect(storagePreviewWords({ kind: 'runs', item_words: 'runs', purge: { by: 'started' } },
      { items: 1, oldest_at: NOON, newest_at: NOON })).toBe('1 run started on Jun 15, 2026. Nothing is deleted yet.');
  });

  it('with nothing older, it says so, and nothing about what a purge would leave', () => {
    expect(storagePreviewWords(calendar, { items: 0 })).toBe('Nothing is older than that.');
  });

  it("a mailbox's says which attachments go with its messages and which another use keeps, before the note", () => {
    const mail = { kind: 'mail:work', item_words: 'messages', purge: { by: 'received' as const } };
    expect(storagePreviewWords(mail, { items: 120, oldest_at: NOON, newest_at: NOON, attachments: { items: 42, bytes: 300 * 1_048_576, kept: 1 } }))
      .toBe('120 messages received on Jun 15, 2026. Nothing is deleted yet. With them go 42 attachments nothing else uses, about 300.0 MB. '
        + `1 attachment of theirs stays: something else uses it. ${MAIL_COPIES_PURGE_NOTE}`);
    // No message to delete: nothing goes with them either.
    expect(storagePreviewWords(mail, { items: 0, attachments: { items: 0, bytes: 0 } })).toBe('Nothing is older than that.');
  });

  it('a receipt says what went and the space it freed: rows inside the database file, a file\'s bytes on the disk', () => {
    expect(storageReceiptWords({ kind: 'mail:work', item_words: 'messages' }, { deleted: 120, bytes_freed: 30 * 1_048_576,
      attachments: { deleted: 42, blocked: 0, bytes_freed: 300 * 1_048_576 } }))
      .toBe('Deleted 120 messages and 42 attachments. That freed about 30.0 MB inside the database file and about 300.0 MB on the disk.');
    expect(storageReceiptWords({ kind: 'files:received', item_words: 'files' }, { deleted: 1, bytes_freed: 2_048 }))
      .toBe('Deleted 1 file. That freed about 2 KB on the disk.');
    expect(storageReceiptWords({ kind: 'runs', item_words: 'runs' }, { deleted: 0 })).toBe('Nothing was deleted.');
  });

  it('visits go by when each came; webhook deliveries say why some stay', () => {
    expect(storagePreviewWords({ kind: 'page_visits', item_words: 'visits', purge: { by: 'visited' } }, { items: 3, oldest_at: NOON, newest_at: NOON }))
      .toBe('3 visits on Jun 15, 2026. Nothing is deleted yet.');
    expect(storagePreviewWords({ kind: 'webhook_deliveries', item_words: 'deliveries', purge: { by: 'received' } },
      { items: 4, oldest_at: NOON, newest_at: NOON, kept: 2 }))
      .toBe('4 deliveries received on Jun 15, 2026. Nothing is deleted yet. 2 deliveries from before then stay: they still guard against a '
        + 'retry from the sender, something still waits on them, or you chose to keep them.');
  });

  it('conversations go by when each was last active', () => {
    expect(storagePreviewWords({ kind: 'conversations', item_words: 'conversations', purge: { by: 'active' } },
      { items: 12, bytes: 3 * 1_048_576, oldest_at: NOON - 100 * DAY, newest_at: NOON, kept: 2 }))
      .toMatch(/^12 conversations last active from \w{3} \d{1,2}, 2026 to Jun 15, 2026, about 3\.0 MB\. Nothing is deleted yet\. 2 conversations from before then stay: something still uses them\.$/u);
  });

  it("a Records kind by one of its own dates names that date in the pack's words; by when saved, as before", () => {
    const body = { kind: 'records:recued-core/body-signals/daily_metric', item_words: 'rows',
      purge: { by: 'saved' as const, export: 'records' as const, dates: [{ field: 'day', label: 'Day', kind: 'date' as const }] } };
    expect(storagePreviewWords(body, { by: 'day', items: 36, bytes: 12_288, oldest_at: NOON - 100 * DAY, newest_at: NOON }))
      .toMatch(/^36 rows by Day from \w{3} \d{1,2}, 2026 to Jun 15, 2026, about 12 KB\. Nothing is deleted yet\.$/u);
    expect(storagePreviewWords(body, { items: 2, oldest_at: NOON, newest_at: NOON })).toBe('2 rows saved on Jun 15, 2026. Nothing is deleted yet.');
  });

  it("received files: by when Recued received them, what something still uses, what Recued holds the only copy of, and that only Recued's copy goes", () => {
    const files = { kind: 'files:received', item_words: 'files', purge: { by: 'received' as const } };
    expect(storagePreviewWords(files, { items: 4, bytes: 3 * 1_048_576, oldest_at: NOON, newest_at: NOON, kept: 2, only_copy: 3 })).toBe(
      '4 files received on Jun 15, 2026, about 3.0 MB. Nothing is deleted yet. 2 files from before then stay: something still uses them. '
      + '3 files from before then that you uploaded, were sent through a drop link or a tool made stay: Recued holds their only copy. '
      + `Delete each in Data → Files. ${FILES_COPIES_PURGE_NOTE}`);
    // Nothing to delete: still what stays and why, never the note on what a delete takes.
    expect(storagePreviewWords(files, { items: 0, only_copy: 1 })).toBe('Nothing is older than that. '
      + '1 file from before then that you uploaded, were sent through a drop link or a tool made stays: Recued holds its only copy. Delete it in Data → Files.');
  });
});

describe('⛔ D-403 — the composition seam: the route HANDS the panel its callers', () => {
  const bootstrap = readFileSync(new URL('../webclient-bootstrap.ts', import.meta.url), 'utf8');
  const route = readFileSync(new URL('../settings/bootstrap-settings-route.ts', import.meta.url), 'utf8');

  it('builds each caller from its real rpc, passes it to the route, and the route forwards it into the mount', () => {
    for (const [caller, method] of [
      ['storageKindsCaller', 'storage.kinds.read'], ['storagePurgePreviewCaller', 'storage.purge.preview'],
      ['storagePurgeRunCaller', 'storage.purge.run'], ['storageRecordsExportCaller', 'records.export'],
      ['storageRunsExportCaller', 'audit.export.page'],
    ] as const) {
      expect(bootstrap, caller).toMatch(new RegExp(`const ${caller} =[\\s\\S]{0,240}'${method.replaceAll('.', '\\.')}'`, 'u'));
      expect(bootstrap, caller).toMatch(new RegExp(`\\n\\s+(?:${caller},|${caller}: switchWorkTracker\\.track\\(${caller}\\),)`, 'u'));
    }
    expect(route).toMatch(/readKinds: opts\.storageKindsCaller!/u);
    expect(route).toMatch(/preview: opts\.storagePurgePreviewCaller!/u);
    expect(route).toMatch(/run: opts\.storagePurgeRunCaller!/u);
    expect(route).toMatch(/exportRecords: opts\.storageRecordsExportCaller/u);
    expect(route).toMatch(/exportRuns: opts\.storageRunsExportCaller/u);
    // The delete is tracked, so a route switch waits for it rather than dropping its answer.
    expect(bootstrap).toMatch(/storagePurgeRunCaller: switchWorkTracker\.track\(storagePurgeRunCaller\)/u);
  });

  it('is a Server tab named Storage, after Maintenance', () => {
    expect(SERVER_SUBTAB_LABELS.storage).toBe('Storage');
    expect(Object.keys(SERVER_SUBTAB_LABELS).indexOf('storage')).toBe(Object.keys(SERVER_SUBTAB_LABELS).indexOf('maintenance') + 1);
  });
});
