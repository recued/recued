/** D-410 slice 12b — a case's sealed details kept whole while two writers change them at once (§12 slice 12b's known
 *  gap: "a reminder's copy landing back while a client's email is rated can lose one of the two writes to the case's
 *  sealed details"). Opening and sealing the details wait on the codec, so a reminder's copy landing back
 *  (`reminderLanded`, in the reminders' own lane) can read them while the worker rates a client's email (`rate`) or
 *  prices it (`notePrice`). Each wrote what it had read with its own change, so the later write put back what the
 *  earlier one changed. Now each lands only over the details it read, and reads them again when another write came first.
 *  Through a real database and the store's own codec, held once a writer has opened the details, so that the other
 *  writer's write lands in between. */
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAiAutomationStore, type AiAutomationCaseDetails } from '../ai-automation/ai-automation-store.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import { createPreapprovalCodec, type PreapprovalCodec } from '../storage/preapproval-codec.js';

const AT = Date.UTC(2026, 11, 15, 9);
const DISH = 'dsh_mail';
/** A reminder's copy, landed back in its Gmail thread. */
const LANDED = {
  thread_key: mailThreadLinkKey({ slug: 'gmail-main', thread_id: 'thread_9', seed_record_id: 'mail_rec_9' }),
  slug: 'gmail-main', thread_id: 'thread_9', mail: { slug: 'gmail-main', record_id: 'mail_rec_9' },
} as const;
const RATED = { rank: 'important', rated: 'important', forged: false, variables: { promised_date: '2026-12-20' } } as const;

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

/** An invoice's case, through a store whose codec can hold a writer once it has opened the case's details. */
const world = async () => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  const real = createPreapprovalCodec(() => new Uint8Array(32).fill(7));
  /** `left`: how many of the next openings wait to be let go. */
  const hold = { left: 0, waiting: [] as Array<() => void> };
  const codec: PreapprovalCodec = {
    assertUnlocked: () => real.assertUnlocked(),
    sealSync: (value) => real.sealSync(value),
    seal: (value) => real.seal(value),
    open: async (value) => {
      const opened = await real.open(value);
      if (hold.left > 0) {
        hold.left -= 1;
        await new Promise<void>((go) => { hold.waiting.push(go); });
      }
      return opened;
    },
  };
  const store = createAiAutomationStore(db, codec, () => AT);
  const opened = await store.openGettingPaidCase({
    dish_id: DISH, invoice_key: 'invoice-book:inv_12', sender: 'ana@example.test', slug: 'gmail-main',
    due_on: '2026-12-20', time_zone: 'UTC',
  });
  const case_id = opened!.case.case_id;
  /** Starts a write, and comes back once it has opened the case's details and waits: what it read is fixed. */
  const heldAfterReading = async <T>(write: () => Promise<T>, openings = 1) => {
    hold.left = openings;
    const state: { settled: boolean } = { settled: false };
    const writing = write().finally(() => { state.settled = true; });
    writing.catch(() => undefined);
    await vi.waitFor(() => { expect(hold.waiting).toHaveLength(1); });
    return {
      settled: (): boolean => state.settled,
      /** Lets it go on from where it waits. */
      letGo: (): void => { hold.waiting.shift()!(); },
      /** Lets it go on, and waits for it to finish. */
      finish: async (): Promise<T> => { hold.waiting.shift()!(); return writing; },
      writing,
    };
  };
  /** Another writer's details, written straight into the case. */
  const writeOver = async (details: AiAutomationCaseDetails): Promise<void> => {
    db.prepare('UPDATE ai_automation_cases SET ciphertext=? WHERE case_id=?').run(await real.seal(details), case_id);
  };
  return { db, store, case_id, hold, heldAfterReading, writeOver };
};

describe('D-410 slice 12b — two writes to a case\'s sealed details at once', () => {
  it('keeps a reminder\'s landing that came while a client\'s email was being rated, and the rating', async () => {
    const w = await world();
    const rating = await w.heldAfterReading(() => w.store.rate(w.case_id, RATED));
    // The copy lands back while the rating holds the details it read.
    expect(await w.store.reminderLanded(w.case_id, LANDED)).toBe(true);
    expect(rating.settled()).toBe(false);
    await rating.finish();
    expect(await w.store.details(w.case_id)).toEqual({
      sender: 'ana@example.test', slug: 'gmail-main', thread_id: 'thread_9', variables: { promised_date: '2026-12-20' },
      reminder_mail: { slug: 'gmail-main', record_id: 'mail_rec_9' },
    });
    expect(w.store.caseById(w.case_id)).toMatchObject({ thread_key: LANDED.thread_key, rank: 'important', rated_max: 'important' });
  });

  it('keeps a client\'s email rated while a reminder\'s landing was being written, and the landing', async () => {
    const w = await world();
    const landing = await w.heldAfterReading(() => w.store.reminderLanded(w.case_id, LANDED));
    await w.store.rate(w.case_id, { ...RATED, variables: { says_paid: true } });
    expect(landing.settled()).toBe(false);
    // The case still moves to the copy's thread.
    expect(await landing.finish()).toBe(true);
    expect(await w.store.details(w.case_id)).toEqual({
      sender: 'ana@example.test', slug: 'gmail-main', thread_id: 'thread_9', variables: { says_paid: true },
      reminder_mail: { slug: 'gmail-main', record_id: 'mail_rec_9' },
    });
    expect(w.store.caseById(w.case_id)).toMatchObject({ thread_key: LANDED.thread_key, rank: 'important' });
  });

  it('keeps a reminder\'s landing that came while a price was being noted, and the price', async () => {
    const w = await world();
    const price = { none: ['No price: your price recipe could not be run.'], at: AT };
    const noting = await w.heldAfterReading(() => w.store.notePrice(w.case_id, price));
    expect(await w.store.reminderLanded(w.case_id, LANDED)).toBe(true);
    expect(noting.settled()).toBe(false);
    await noting.finish();
    expect(await w.store.details(w.case_id)).toMatchObject({
      thread_id: 'thread_9', reminder_mail: { slug: 'gmail-main', record_id: 'mail_rec_9' }, price,
    });
  });

  it('keeps the highest rating, and what each email said, when two of a case\'s emails are rated at once', async () => {
    const w = await world();
    const first = await w.heldAfterReading(() => w.store.rate(w.case_id, RATED));
    await w.store.rate(w.case_id, { rank: 'critical', rated: 'critical', forged: true, variables: { disputes: true } });
    expect(first.settled()).toBe(false);
    await first.finish();
    expect(await w.store.details(w.case_id)).toMatchObject({ variables: { promised_date: '2026-12-20', disputes: true } });
    expect(w.store.caseById(w.case_id)).toMatchObject({ rated_max: 'critical', forged: true });
  });

  it('leaves a case with no details where it is when a reminder\'s copy lands', async () => {
    const w = await world();
    w.db.prepare('UPDATE ai_automation_cases SET ciphertext=NULL WHERE case_id=?').run(w.case_id);
    expect(await w.store.reminderLanded(w.case_id, LANDED)).toBe(false);
    expect(w.store.caseById(w.case_id)?.thread_key).not.toBe(LANDED.thread_key);
    expect(await w.store.details(w.case_id)).toBeNull();
  });

  it('brings back nothing of a case taken away while its details were being changed', async () => {
    const w = await world();
    const rating = await w.heldAfterReading(() => w.store.rate(w.case_id, RATED));
    w.store.forgetDish(DISH);
    await rating.finish();
    expect(w.store.caseById(w.case_id)).toBeNull();
    expect(w.db.prepare('SELECT COUNT(*) AS n FROM ai_automation_cases').get()).toEqual({ n: 0 });
  });

  it('writes nothing, and says so, when the details keep changing under a writer', async () => {
    const w = await world();
    const rating = await w.heldAfterReading(() => w.store.rate(w.case_id, RATED), Number.POSITIVE_INFINITY);
    let written = 0;
    for (;;) {
      written += 1;
      await w.writeOver({ sender: 'ana@example.test', slug: 'gmail-main', thread_id: `thread_${written}`, variables: {} });
      rating.letGo();
      await vi.waitFor(() => { expect(rating.settled() || w.hold.waiting.length === 1).toBe(true); });
      if (rating.settled()) break;
      expect(written).toBeLessThan(20);
    }
    await expect(rating.writing).rejects.toThrow('kept changing');
    w.hold.left = 0;
    // The last details written over it stand, and the rating changed nothing.
    expect(await w.store.details(w.case_id)).toEqual({
      sender: 'ana@example.test', slug: 'gmail-main', thread_id: `thread_${written}`, variables: {},
    });
    expect(w.store.caseById(w.case_id)).toMatchObject({ rank: 'routine' });
    expect(w.store.caseById(w.case_id)?.rated_max).toBeUndefined();
  });

  it('writes a case\'s sealed details, once it is open, in one statement only', () => {
    const source = readFileSync(new URL('../ai-automation/ai-automation-store.ts', import.meta.url), 'utf8');
    const updates = source.match(/UPDATE\s+ai_automation_cases\s+SET[\s\S]*?WHERE/gu) ?? [];
    expect(updates.length).toBeGreaterThan(10);
    expect(updates.filter((statement) => /\bciphertext\b/u.test(statement))).toEqual([
      'UPDATE ai_automation_cases SET ciphertext=?, updated_at=? WHERE',
    ]);
  });
});
