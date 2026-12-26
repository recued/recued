import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollectionListQuery, CollectionRecord, MailLabelCatalog } from '@recued/contracts';
import { formatClientDateTime, formatExactDateTime } from '@recued/ui-shared';
import { renderMailRow } from '../data/collection-explorer.js';
import { createMailInbox, defaultMailInboxFilters, MAIL_INBOX_PAGE_SIZE, mailInboxMemory } from '../data/mail-inbox.js';

const row = (n: number): CollectionRecord => ({
  record_id: `mail-${String(n).padStart(3, '0')}`, received_at: 1_700_000_000_000 + Math.floor(n / 4),
  modified_at: 1_700_000_000_000, source_id: String(n), size_bytes: 10,
  hot_fields: { subject: `Message ${n}`, direction: n % 5 === 0 ? 'outbound' : 'inbound',
    is_read: n % 3 === 0, is_flagged: n % 7 === 0, has_attachments: n % 4 === 0 },
});
const fixture = (count = 80) => {
  const rows = Array.from({ length: count }, (_, index) => row(count - index));
  const requests: CollectionListQuery[] = [];
  let fail = false;
  const list = async (query: CollectionListQuery) => {
    requests.push(structuredClone(query));
    if (fail) { fail = false; throw new Error('Mail is temporarily unavailable.'); }
    return { records: rows.filter(row => Object.entries(query.filters ?? {}).every(([key, value]) => row.hot_fields[key] === value))
      .filter(row => !query.before || row.received_at < query.before.received_at
        || row.received_at === query.before.received_at && row.record_id < query.before.record_id)
      .slice(0, query.limit) };
  };
  return { rows, requests, list, failNext: () => { fail = true; } };
};
const delayed = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

describe('mailbox filters and page continuity', () => {
  it('applies status, direction and attachment filters at the server before requesting a page', async () => {
    const { requests, list } = fixture(); const inbox = createMailInbox(list, () => {});
    await inbox.select('work');
    await inbox.filter({ status: 'unread', direction: 'received', attachments: true });
    expect(requests.at(-1)).toEqual({ platform: 'mail', slug: 'work',
      filters: { is_read: false, direction: 'inbound', has_attachments: true }, limit: MAIL_INBOX_PAGE_SIZE + 1 });
    expect(inbox.snapshot()!.records.map(row => row.record_id)).toEqual(['mail-076', 'mail-068', 'mail-064', 'mail-056', 'mail-052', 'mail-044', 'mail-032', 'mail-028', 'mail-016', 'mail-008', 'mail-004']);
    await inbox.filter({ status: 'starred', direction: 'sent', attachments: false });
    expect(inbox.snapshot()!.records.map(row => row.record_id)).toEqual(['mail-070', 'mail-035']);
  });

  it('opens saved mail before a slow Gmail catalog arrives and keeps label IDs scoped to their mailbox', async () => {
    const { list } = fixture();
    const pending = delayed<MailLabelCatalog>();
    const personal = { slug: 'personal', incarnation: 'personal-v1', labels: [{ id: 'Label_42', name: 'Home' }] };
    const inbox = createMailInbox(list, () => {}, undefined, undefined,
      ({ slug }) => slug === 'work' ? pending.promise : Promise.resolve(personal));
    await inbox.select('work', true);
    expect(inbox.snapshot()?.records).toHaveLength(MAIL_INBOX_PAGE_SIZE);
    await inbox.select('personal', true);
    pending.resolve({ slug: 'work', incarnation: 'work-v1', labels: [{ id: 'Label_42', name: 'Projects' }] });
    await pending.promise;
    expect(inbox.snapshot()?.labels).toEqual(personal);
  });

  it('walks timestamp ties without gaps and uses a lookahead row to confirm the end', async () => {
    const { list, requests, rows } = fixture(65); const inbox = createMailInbox(list, () => {});
    await inbox.select('work'); expect(inbox.snapshot()!.records).toHaveLength(30);
    const last = inbox.snapshot()!.records.at(-1)!;
    await inbox.more();
    expect(requests[1]!.before).toEqual({ received_at: last.received_at, record_id: last.record_id });
    await inbox.more(); expect(inbox.snapshot()!.records).toEqual(rows); expect(inbox.snapshot()!.hasMore).toBe(false);
    await inbox.more(); expect(requests).toHaveLength(3);
  });

  it('retries the failed next page without losing the previous page or its cursor', async () => {
    const { list, requests, failNext } = fixture(); const inbox = createMailInbox(list, () => {});
    await inbox.select('work'); const before = [...inbox.snapshot()!.records];
    failNext(); await inbox.more();
    expect(inbox.snapshot()!.records).toEqual(before); expect(inbox.snapshot()!.error).toContain('unavailable');
    await inbox.retry(); expect(requests[2]).toEqual(requests[1]); expect(inbox.snapshot()!.records).toHaveLength(60);
    expect(inbox.snapshot()!.error).toBeUndefined();
  });

  it('retires older filter and mailbox responses and prevents duplicate next-page requests', async () => {
    const { list } = fixture(); const pending = delayed<{ records: CollectionRecord[] }>();
    let hold = false, heldCalls = 0;
    const inbox = createMailInbox(query => { if (hold) { heldCalls++; return pending.promise; } return list(query); }, () => {});
    await inbox.select('work'); hold = true;
    const older = inbox.more(); void inbox.more(); expect(heldCalls).toBe(1);
    hold = false; await inbox.filter({ status: 'starred', direction: 'all', attachments: false });
    await inbox.select('other');
    pending.resolve({ records: [row(1)] }); await older;
    expect(inbox.snapshot()!.slug).toBe('other'); expect(inbox.snapshot()!.filters.status).toBe('all');
    expect(inbox.snapshot()!.records[0]!.record_id).toBe('mail-080');
    await inbox.select('work'); expect(inbox.snapshot()!.filters.status).toBe('starred');
  });

  it('clears the old result scope on a failed filter change and retries those exact filters', async () => {
    const { list, requests, failNext } = fixture(); const inbox = createMailInbox(list, () => {});
    await inbox.select('work'); failNext(); await inbox.filter({ status: 'starred', direction: 'all', attachments: false });
    expect(inbox.snapshot()!.records).toEqual([]); expect(inbox.snapshot()!.pages).toBe(0);
    expect(inbox.snapshot()!.filters.status).toBe('starred');
    await inbox.retry(); expect(requests.at(-1)).toEqual(requests.at(-2)); expect(inbox.snapshot()!.records.length).toBeGreaterThan(0);
  });

  it('rejects ignored filters or a repeated page from an older server instead of showing misleading results', async () => {
    const { list, rows } = fixture(); let ignore = false;
    const inbox = createMailInbox(query => ignore ? Promise.resolve({ records: rows.slice(0, 31) }) : list(query), () => {});
    await inbox.select('work'); const before = [...inbox.snapshot()!.records]; ignore = true;
    await inbox.more(); expect(inbox.snapshot()!.records).toEqual(before); expect(inbox.snapshot()!.error).toContain('advance');
    await inbox.filter({ status: 'starred', direction: 'all', attachments: false });
    expect(inbox.snapshot()!.records).toEqual([]); expect(inbox.snapshot()!.error).toContain('filters');
  });

  it('preserves filter and page hints across route mounts within one server, without caching bodies across servers', async () => {
    const { list } = fixture(); const owner = {}, memory = mailInboxMemory(owner);
    const inbox = createMailInbox(list, () => {}, memory); await inbox.select('work'); await inbox.more();
    const position = { recordId: 'mail-025', nearby: ['mail-024'], scrollTop: 700, hash: '#data/mail' };
    inbox.rememberPosition(position); inbox.dispose();
    const remounted = createMailInbox(list, () => {}, mailInboxMemory(owner));
    expect(remounted.snapshot()).toBeNull(); expect(remounted.selectedSlug()).toBe('work');
    await remounted.select('work'); expect(remounted.snapshot()!.records).toHaveLength(60); expect(remounted.position()).toEqual(position);
    const other = createMailInbox(list, () => {}, mailInboxMemory({})); expect(other.selectedSlug()).toBeUndefined();
    await other.select('work'); expect(other.snapshot()!.records).toHaveLength(30);
    await remounted.filter({ status: 'unread', direction: 'all', attachments: false });
    await remounted.select('other'); expect(remounted.snapshot()!.filters).toEqual(defaultMailInboxFilters());
    await remounted.select('work'); expect(remounted.snapshot()!.filters.status).toBe('unread');
  });

  it('removes a message that no longer matches after verified mail triage and refills loaded pages on refresh', async () => {
    const { list, rows } = fixture(); const inbox = createMailInbox(list, () => {});
    await inbox.select('work'); await inbox.filter({ status: 'unread', direction: 'all', attachments: false }); await inbox.more();
    const first = inbox.snapshot()!.records[0]!, changed = { ...first, hot_fields: { ...first.hot_fields, is_read: true } };
    rows.splice(rows.findIndex(row => row.record_id === changed.record_id), 1, changed);
    inbox.reconcile(changed); expect(inbox.snapshot()!.records.some(row => row.record_id === changed.record_id)).toBe(false);
    await inbox.refresh(); expect(inbox.snapshot()!.pages).toBe(2);
    expect(inbox.snapshot()!.records.some(row => row.record_id === changed.record_id)).toBe(false);
  });
});

it('a row says the day and the minute an email came, never the second', () => {
  const email = { ...row(1), received_at: Date.UTC(2026, 11, 20, 14, 5, 37) };
  const said = formatClientDateTime(email.received_at, { includeSeconds: false });
  expect(formatExactDateTime(email.received_at)).toContain(':37');
  for (const html of [renderMailRow(email, 'data-action'),
    renderMailRow(email, 'data-action', undefined, undefined, { action: 'open', focusAttr: 'data-f', current: false, tabStop: false, busy: false })]) {
    expect(html).toContain(said);
    expect(html).not.toContain(':37');
  }
});

describe('a snoozed conversation in "All saved mail"', () => {
  afterEach(() => { vi.useRealTimers(); });

  /** What the server answers: the saved emails, those of the snoozed conversation with the time it comes back. */
  const snoozed = () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const { rows } = fixture(3);
    const until = Date.now() + 3_600_000;
    const state = { until: until as number | undefined, showing: true, reads: 0 };
    const inbox = createMailInbox(async () => {
      state.reads++;
      return { records: rows.map(row => row.record_id === 'mail-002' && state.until !== undefined ? { ...row, snoozed_until: state.until } : row) };
    }, () => {}, undefined, {
      list: async () => { throw new Error('The Inbox view was not asked for.'); },
      change: async () => { throw new Error('No snooze was changed.'); },
      canRefresh: () => state.showing,
    });
    const words = () => inbox.snapshot()!.records.map(row => renderMailRow(row, 'data-action').includes(
      `Snoozed until ${formatClientDateTime(until, { includeSeconds: false })}`));
    return { inbox, state, until, words };
  };

  it('stays in the list and says the day and time it comes back, until it is back', async () => {
    const { inbox, state, until, words } = snoozed();
    await inbox.select('work', true, true);
    expect(words()).toEqual([false, true, false]);
    // Nothing is read again before then, and once it is back the row no longer says so.
    await vi.advanceTimersByTimeAsync(3_599_000); expect(state.reads).toBe(1);
    state.until = undefined;
    await vi.advanceTimersByTimeAsync(until - Date.now()); expect(state.reads).toBe(2);
    expect(words()).toEqual([false, false, false]);
    await vi.advanceTimersByTimeAsync(3_600_000); expect(state.reads).toBe(2);
    inbox.dispose();
  });

  it('leaves the list alone while an email is open, and asks again where this clock is ahead of the server\'s', async () => {
    const { inbox, state, until, words } = snoozed();
    await inbox.select('work', true, true);
    state.showing = false;
    await vi.advanceTimersByTimeAsync(until - Date.now()); expect(state.reads).toBe(1);
    state.showing = true;
    // Still snoozed by the server's clock.
    await vi.advanceTimersByTimeAsync(5000); expect(state.reads).toBe(2); expect(words()).toEqual([false, true, false]);
    state.until = undefined;
    await vi.advanceTimersByTimeAsync(5000); expect(state.reads).toBe(3); expect(words()).toEqual([false, false, false]);
    inbox.dispose();
  });
});
