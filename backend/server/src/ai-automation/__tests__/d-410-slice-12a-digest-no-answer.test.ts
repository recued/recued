/** D-410 slice 12a — the digest counts the follow-ups that came to nothing (§7.5, §8): an outreach case closed with no
 *  answer after its last follow-up; and, said apart, one closed because the follow-up its turn was asked for never went,
 *  which is no follow-up nobody answered. Each case stepped through its own playbook in the store, as the service steps
 *  it, and counted in the span it closed in. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { OUTREACH_TIMING, aiAutomationDigestSaid, type AiAutomationCaseEvent } from '@recued/contracts';
import { createAiAutomationStore } from '../ai-automation-store.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WAIT = OUTREACH_TIMING.follow_up_after_ms;
const NOW = Date.parse('2026-12-12T08:00:00Z');
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const setup = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock);
  let n = 0;
  /** The owner's email to `to`, sent at `sent_at` and given to the automation: its outreach case. */
  const given = async (to: string, sent_at: number, dish_id = 'dsh_desk'): Promise<string> => {
    n += 1;
    clock = sent_at;
    const opened = await store.openOutreachCase({
      dish_id, thread_key: `${dish_id}:th-${String(n)}`, sender: to, slug: 'work', thread_id: `th-${String(n)}`,
      watch_id: `w-${String(n)}`, sent_at,
    });
    clock = NOW;
    expect(opened.opened).toBe(true);
    return opened.case.case_id;
  };
  /** One event in a case, stepped at its own time. */
  const step = (case_id: string, event: AiAutomationCaseEvent) => {
    clock = event.at;
    const stepped = store.step(case_id, event);
    clock = NOW;
    expect(stepped).not.toBeNull();
    return stepped!;
  };
  /** Its timer asks for a follow-up at `at`, and the follow-up goes an hour later: when the next wait starts. */
  const followedUp = (case_id: string, at: number): number => {
    expect(step(case_id, { kind: 'timer', at }).effects).toContain('remind');
    expect(step(case_id, { kind: 'reply_sent', at: at + HOUR, by: 'automation', offers_fix: false, reminder: true }).life)
      .toMatchObject({ state: 'waiting', reminded: false });
    return at + HOUR;
  };
  const ends = () => db.prepare('SELECT case_id, dish_id, end_kind, ended_at FROM ai_automation_case_ends ORDER BY ended_at, dish_id').all();
  return { store, given, step, followedUp, ends };
};

describe('D-410 slice 12a — the digest counts each follow-up case that got no answer (§7.5, §8)', () => {
  it('no answer after its last follow-up: counted once, in the span it closed in, and only for its own automation', async () => {
    const { store, given, step, followedUp, ends } = setup();
    // Two follow-ups, each an hour after its timer, and no answer: closed 2 hours ago.
    const sent = NOW - 3 * WAIT - 4 * HOUR;
    const ana = await given('ana@shop.example', sent);
    const second = followedUp(ana, followedUp(ana, sent + WAIT) + WAIT);
    expect(step(ana, { kind: 'timer', at: second + WAIT }).life).toMatchObject({ state: 'no_answer', closed: true, follow_ups: 2 });
    expect(second + WAIT).toBe(NOW - 2 * HOUR);
    // Another automation's, closed the same way in the same span.
    const theirs = await given('ana@shop.example', sent, 'dsh_other');
    step(theirs, { kind: 'timer', at: followedUp(theirs, followedUp(theirs, sent + WAIT) + WAIT) + WAIT });

    const counts = store.digestCounts('dsh_desk', NOW - DAY, NOW);
    expect(counts).toMatchObject({ no_answer: 1, follow_up_unsent: 0, resolved: 0, escalated: 0 });
    expect(aiAutomationDigestSaid(counts)).toEqual(['1 message it followed up got no answer.']);
    // Closed before the span: not in it.
    expect(store.digestCounts('dsh_desk', NOW - 2 * HOUR, NOW).no_answer).toBe(0);
    // A timer on the closed case ends nothing again.
    step(ana, { kind: 'timer', at: NOW - HOUR });
    expect(ends()).toEqual([
      { case_id: ana, dish_id: 'dsh_desk', end_kind: 'no_answer', ended_at: NOW - 2 * HOUR },
      { case_id: theirs, dish_id: 'dsh_other', end_kind: 'no_answer', ended_at: NOW - 2 * HOUR },
    ]);
  });

  it('a follow-up that never went closes its case after another wait: said apart, never as one nobody answered', async () => {
    const { store, given, step, followedUp, ends } = setup();
    // Its turn was asked for the first follow-up, and nothing went.
    const sent = NOW - 2 * WAIT - 3 * HOUR;
    const ben = await given('ben@shop.example', sent);
    expect(step(ben, { kind: 'timer', at: sent + WAIT }).effects).toContain('remind');
    expect(step(ben, { kind: 'timer', at: sent + 2 * WAIT - HOUR }).life).toMatchObject({ state: 'waiting', closed: false });
    expect(step(ben, { kind: 'timer', at: sent + 2 * WAIT }).life).toMatchObject({ state: 'no_answer', closed: true, follow_ups: 0 });
    // One follow-up went; the second never did.
    const sent2 = NOW - 3 * WAIT - 3 * HOUR;
    const cy = await given('cy@shop.example', sent2);
    const went = followedUp(cy, sent2 + WAIT);
    expect(step(cy, { kind: 'timer', at: went + WAIT }).effects).toContain('remind');
    expect(step(cy, { kind: 'timer', at: went + 2 * WAIT }).life).toMatchObject({ state: 'no_answer', closed: true, follow_ups: 1 });

    const counts = store.digestCounts('dsh_desk', NOW - DAY, NOW);
    expect(counts).toMatchObject({ no_answer: 0, follow_up_unsent: 2 });
    expect(aiAutomationDigestSaid(counts)).toEqual(['2 cases closed when their follow-ups did not go.']);
    expect(ends()).toEqual([
      { case_id: ben, dish_id: 'dsh_desk', end_kind: 'follow_up_unsent', ended_at: NOW - 3 * HOUR },
      { case_id: cy, dish_id: 'dsh_desk', end_kind: 'follow_up_unsent', ended_at: NOW - 2 * HOUR },
    ]);
  });

  it('a follow-up case that ends any other way is neither: asked to stop, the owner writing, its watch ended, the stop list', async () => {
    const { store, given, step, ends } = setup();
    const sent = NOW - 4 * DAY;
    const dee = await given('dee@shop.example', sent);
    expect(step(dee, { kind: 'message', at: NOW - 5 * HOUR, read: { asked_to_stop: true } }).life.state).toBe('stopped');
    const eve = await given('eve@shop.example', sent);
    expect(step(eve, { kind: 'reply_sent', at: NOW - 4 * HOUR, by: 'owner', offers_fix: false }).life.state).toBe('ended');
    const fay = await given('fay@shop.example', sent);
    expect(store.endOutreach(fay, true)?.state).toBe('replied');
    const gus = await given('gus@shop.example', sent);
    expect(store.endOutreach(gus, false)?.state).toBe('ended');
    const hal = await given('hal@shop.example', sent);
    expect(store.stopOutreach(hal)?.state).toBe('stopped');
    // And a timer on each closes nothing more.
    for (const case_id of [dee, eve]) step(case_id, { kind: 'timer', at: NOW - HOUR });

    expect(ends()).toEqual([]);
    expect(aiAutomationDigestSaid(store.digestCounts('dsh_desk', NOW - 7 * DAY, NOW))).toEqual([]);
  });
});
