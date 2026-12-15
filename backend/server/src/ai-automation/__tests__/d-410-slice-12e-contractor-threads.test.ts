/** D-410 slice 12e, its third part — the store's side of a tenant's request's contractor (ruling 34): the thread
 *  Recued's email to them opened, kept before it goes and joined to its case once its copy lands; and their answers in
 *  it, waiting for a pass of their own. Over the real store, foreign keys on as the server opens it. The module's use of
 *  them is `d-410-slice-12e-tenant-contractors.test.ts`'s; the service's, `ai-automation-service.test.ts`'s. Its sixth
 *  part — a thread the contractor started, joined to the one open repair Recued asked them about by their address. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import type { TenantRequestCaseLife } from '@recued/contracts';

import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createAiAutomationStore } from '../ai-automation-store.js';

const NOW = 1_800_000_000_000;
const JOE = 'joe@plumbing.example';
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const world = () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  dbs.push(db);
  ensureChatSchema(db);
  const clock = { t: NOW };
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock.t);
  /** A case on its own thread, for a dish. */
  const opened = (thread_key: string, dish_id = 'dsh_desk') =>
    store.claimSync({ thread_key, dish_id, sender: 'sam@mail.example', slug: 'work', thread_id: thread_key }).case;
  return { db, store, clock, opened };
};

describe('D-410 slice 12e, its third part — the contractor\'s thread, kept before the email goes and joined once its copy lands', () => {
  it('joins its case once, as the email\'s; its holder is the case\'s, and a claim on it finds the case, never opens one', async () => {
    const w = world();
    const held = w.opened('th-tap');
    w.store.noteContractorThread({ reconciliation_id: 'aiar_1', case_id: held.case_id, repair_at: NOW - 1_000, to: JOE });
    // Kept once: the same email again is the same.
    w.store.noteContractorThread({ reconciliation_id: 'aiar_1', case_id: held.case_id, repair_at: NOW, to: 'ann@pipes.example' });
    expect(w.store.contractorThreadOf('th-joe')).toBeNull();
    expect(w.store.holderOf('th-joe')).toBeNull();
    expect(w.store.contractorThreadLanded('aiar_1', 'th-joe')).toBe(held.case_id);
    const thread = w.store.contractorThreadOf('th-joe')!;
    expect(thread).toMatchObject({ case_id: held.case_id, dish_id: 'dsh_desk', repair_at: NOW - 1_000 });
    expect([thread.sentTo(JOE), thread.sentTo(' JOE@Plumbing.example '), thread.sentTo('ann@pipes.example')]).toEqual([true, true, false]);
    expect(w.store.holderOf('th-joe')).toBe('dsh_desk');
    // Another automation's claim stands down; this one's finds the tenant's case: no case opens on the thread.
    expect((await w.store.claim({ thread_key: 'th-joe', dish_id: 'dsh_other', sender: JOE, slug: 'work', thread_id: 'th-joe' })))
      .toMatchObject({ holder: 'dsh_desk', case: { case_id: held.case_id } });
    expect(w.store.caseByThread('th-joe')).toBeNull();
    // Landing again (a second copy, a restart) joins nothing more.
    expect(w.store.contractorThreadLanded('aiar_1', 'th-joe-2')).toBeNull();
    expect(w.store.contractorThreadOf('th-joe-2')).toBeNull();
  });

  it('never a case\'s own thread, nor one for an email it never kept; a thread a later email lands in is the later one\'s', () => {
    const w = world();
    const held = w.opened('th-tap');
    const other = w.opened('th-ana');
    w.store.noteContractorThread({ reconciliation_id: 'aiar_1', case_id: held.case_id, repair_at: NOW - 2_000, to: JOE });
    expect(w.store.contractorThreadLanded('aiar_1', 'th-ana')).toBeNull();
    expect(w.store.contractorThreadLanded('aiar_unknown', 'th-joe')).toBeNull();
    expect(w.store.contractorThreadLanded('aiar_1', 'th-joe')).toBe(held.case_id);
    // A later email to a contractor, for a later repair, lands in the same thread (a provider that threads by subject).
    w.store.noteContractorThread({ reconciliation_id: 'aiar_2', case_id: other.case_id, repair_at: NOW, to: 'ann@pipes.example' });
    expect(w.store.contractorThreadLanded('aiar_2', 'th-joe')).toBe(other.case_id);
    expect(w.store.contractorThreadOf('th-joe')).toMatchObject({ case_id: other.case_id, repair_at: NOW });
    // The earlier email is still kept: its contractor was emailed about its repair.
    expect(w.store.contractorEmailed(held.case_id, NOW - 2_000, JOE)).toBe(true);
    expect(w.store.contractorEmailed(held.case_id, NOW, JOE)).toBe(false);
    expect(w.store.contractorEmailed(other.case_id, NOW, JOE)).toBe(false);
  });
});

describe('D-410 slice 12e, its third part — the contractor\'s answers, waiting for a pass of their own', () => {
  const REF = { dish_id: 'dsh_desk', slug: 'work', record_id: 'mail:j1' };

  it('queued once; due in order; tried again counted or held uncounted; settled; and the worker\'s next look is the sooner of the two queues', () => {
    const w = world();
    const held = w.opened('th-tap');
    expect(w.store.enqueueContractorReply({ ...REF, case_id: held.case_id })).toBe(true);
    expect(w.store.enqueueContractorReply({ ...REF, case_id: held.case_id })).toBe(false);
    expect(w.store.nextDueAt()).toBe(NOW);
    expect(w.store.dueContractorReplies(5).map((reply) => reply.record_id)).toEqual(['mail:j1']);
    w.store.retryContractorReply(REF, NOW + 60_000, 'the model is down');
    expect(w.store.contractorReply('dsh_desk', 'work', 'mail:j1')).toMatchObject({ state: 'waiting', attempts: 1, next_at: NOW + 60_000,
      reason: 'the model is down' });
    expect(w.store.dueContractorReplies(5)).toEqual([]);
    // Held while its automation is paused: no attempt counted, and the reason it last failed kept.
    w.store.retryContractorReply(REF, NOW + 120_000, null, false);
    expect(w.store.contractorReply('dsh_desk', 'work', 'mail:j1')).toMatchObject({ attempts: 1, next_at: NOW + 120_000,
      reason: 'the model is down' });
    // A message of the case's, due sooner, is the worker's next look; once it is gone, the answer's is.
    w.store.enqueue({ dish_id: 'dsh_desk', slug: 'work', record_id: 'mail:m2', case_id: held.case_id });
    expect(w.store.nextDueAt()).toBe(NOW);
    w.store.settle({ dish_id: 'dsh_desk', slug: 'work', record_id: 'mail:m2' }, 'dropped', { reason: 'nothing_to_answer' });
    expect(w.store.nextDueAt()).toBe(NOW + 120_000);
    w.clock.t = NOW + 120_000;
    expect(w.store.dueContractorReplies(5)).toHaveLength(1);
    w.store.settleContractorReply(REF, 'done', 'unread');
    expect(w.store.contractorReply('dsh_desk', 'work', 'mail:j1')).toMatchObject({ state: 'done', reason: 'unread' });
    expect(w.store.dueContractorReplies(5)).toEqual([]);
    expect(w.store.nextDueAt()).toBeUndefined();
    // Settled, it is not tried again.
    w.store.retryContractorReply(REF, NOW, 'again');
    expect(w.store.contractorReply('dsh_desk', 'work', 'mail:j1')).toMatchObject({ state: 'done', attempts: 1 });
  });

  it('a deleted dish takes its contractors\' threads and answers with its cases; another dish\'s stay', () => {
    const w = world();
    const held = w.opened('th-tap');
    const kept = w.opened('th-other', 'dsh_other');
    for (const [one, n] of [[held, 1], [kept, 2]] as const) {
      w.store.noteContractorThread({ reconciliation_id: `aiar_${String(n)}`, case_id: one.case_id, repair_at: NOW, to: JOE });
      w.store.contractorThreadLanded(`aiar_${String(n)}`, `th-joe-${String(n)}`);
      w.store.enqueueContractorReply({ dish_id: one.dish_id, slug: 'work', record_id: `mail:j${String(n)}`, case_id: one.case_id });
    }
    w.store.forgetDish('dsh_desk');
    expect(w.db.prepare('SELECT thread_key FROM ai_automation_case_threads').all()).toEqual([{ thread_key: 'th-joe-2' }]);
    expect(w.db.prepare('SELECT record_id FROM ai_automation_contractor_replies').all()).toEqual([{ record_id: 'mail:j2' }]);
    expect(w.store.holderOf('th-joe-1')).toBeNull();
    expect(w.store.holderOf('th-joe-2')).toBe('dsh_other');
  });
});

describe('D-410 slice 12e, its sixth part — a thread the contractor started, joined by their address alone', () => {
  const CONTRACT = 'rc_01HZY3K8Q2';
  const TAP = { repair: 'the kitchen tap leaks', repair_where: 'the kitchen', repair_since: 'Monday', repair_access: 'any weekday morning',
    repair_kind: 'plumbing' };
  const lifeOf = (w: ReturnType<typeof world>, case_id: string): TenantRequestCaseLife => {
    const held = w.store.caseById(case_id);
    if (held === null || held.life.playbook !== 'tenant_request') throw new Error('no tenant case');
    return held.life;
  };
  /** A tenant's repair on its own thread, reported in full; Recued's email about it to `to` kept, and unless `going`, gone
   *  (the case is Contractor asked) and its copy landed in a thread of its own. */
  const asked = (w: ReturnType<typeof world>, thread_key: string, opts: { to?: string; dish_id?: string; going?: true } = {}) => {
    const held = w.opened(thread_key, opts.dish_id);
    w.store.switchToTenantRequest(held.case_id, CONTRACT);
    w.store.step(held.case_id, { kind: 'message', at: w.clock.t, authenticated: true, read: TAP });
    const reconciliation_id = `aiar_${thread_key}`;
    w.store.noteContractorThread({ reconciliation_id, case_id: held.case_id, repair_at: lifeOf(w, held.case_id).reported_at!, to: opts.to ?? JOE });
    if (opts.going === true) return held.case_id;
    w.store.step(held.case_id, { kind: 'contractor_asked', at: w.clock.t });
    w.store.contractorThreadLanded(reconciliation_id, `th-out-${thread_key}`);
    return held.case_id;
  };
  const claimed = (w: ReturnType<typeof world>, thread_key: string, over: { sender?: string; dish_id?: string; sender_passed?: boolean } = {}) =>
    w.store.claimSync({ thread_key, dish_id: over.dish_id ?? 'dsh_desk', sender: over.sender ?? JOE, slug: 'work', thread_id: thread_key,
      ...(over.sender_passed !== false ? { sender_passed: true } : {}) });

  it('one open repair asked about: the new thread is its case\'s, joined by address; every later email in it is too', async () => {
    const w = world();
    const case_id = asked(w, 'th-tap');
    expect(w.store.contractorRepairs('dsh_desk', ` ${JOE.toUpperCase()} `)).toEqual([{ case_id, repair_at: lifeOf(w, case_id).reported_at }]);
    expect(claimed(w, 'th-new')).toMatchObject({ holder: 'dsh_desk', case: { case_id } });
    expect(w.store.caseByThread('th-new')).toBeNull();
    expect(w.store.contractorThreadOf('th-new')).toMatchObject({ case_id, dish_id: 'dsh_desk', repair_at: lifeOf(w, case_id).reported_at,
      by_address: true });
    expect(w.store.contractorThreadOf('th-out-th-tap')).toMatchObject({ case_id, by_address: false });
    expect(w.store.holderOf('th-new')).toBe('dsh_desk');
    // A later email in it, whoever it is from, and another automation's claim, find the case: no case opens on it.
    expect((await w.store.claim({ thread_key: 'th-new', dish_id: 'dsh_other', sender: 'ann@pipes.example', slug: 'work', thread_id: 'th-new' })))
      .toMatchObject({ holder: 'dsh_desk', case: { case_id } });
    expect(w.store.contractorRepairs('dsh_desk', JOE)).toHaveLength(1);
  });

  it('only for an email that passed its sender check, from the address Recued emailed, to the automation that emailed it', () => {
    const w = world();
    asked(w, 'th-tap');
    for (const [thread_key, over] of [['th-unchecked', { sender_passed: false }], ['th-ann', { sender: 'ann@pipes.example' }],
      ['th-other-dish', { dish_id: 'dsh_other' }]] as const) {
      const claim = claimed(w, thread_key, over);
      expect(claim.case.life.playbook, thread_key).toBe('support');
      expect(w.store.caseByThread(thread_key), thread_key).not.toBeNull();
      expect(w.store.contractorThreadOf(thread_key), thread_key).toBeNull();
    }
    // A thread a case holds already stays the case's.
    const kept = w.opened('th-joe-before');
    expect(claimed(w, 'th-joe-before').case.case_id).toBe(kept.case_id);
    expect(w.store.contractorThreadOf('th-joe-before')).toBeNull();
  });

  it('two or more open repairs asked about: none is joined (the service leaves the email to the owner before it claims)', () => {
    const w = world();
    const first = asked(w, 'th-tap');
    const second = asked(w, 'th-boiler');
    expect(w.store.contractorRepairs('dsh_desk', JOE).map((repair) => repair.case_id).sort()).toEqual([first, second].sort());
    expect(claimed(w, 'th-new').case.life.playbook).toBe('support');
    expect(w.store.contractorThreadOf('th-new')).toBeNull();
  });

  it('counts a repair as it stands: asked, booked, or answered by them; not one done, one asked about afresh, or one never sent', () => {
    const w = world();
    const asking = asked(w, 'th-a');
    const booked = asked(w, 'th-b');
    w.store.step(booked, { kind: 'contractor_reply', at: w.clock.t, read: { visit_date: '2027-01-21' }, authenticated: true }, { time_zone: 'UTC' });
    const declined = asked(w, 'th-c');
    w.store.step(declined, { kind: 'contractor_reply', at: w.clock.t, read: { declines: true }, authenticated: true });
    expect(lifeOf(w, booked).state).toBe('booked');
    expect(lifeOf(w, declined)).toMatchObject({ state: 'with_owner', contractor_heard: true });
    // Done once they had answered it.
    const done = asked(w, 'th-d');
    w.store.step(done, { kind: 'contractor_reply', at: w.clock.t, read: { visit_date: '2027-01-21' }, authenticated: true }, { time_zone: 'UTC' });
    w.store.step(done, { kind: 'tenant_request_done', at: w.clock.t });
    expect(lifeOf(w, done)).toMatchObject({ state: 'done', closed: true, contractor_heard: true });
    // Done, then a new repair asked of another contractor: Joe's email was about the one before.
    const afresh = asked(w, 'th-e');
    w.store.step(afresh, { kind: 'tenant_request_done', at: w.clock.t });
    w.clock.t += 60_000;
    w.store.step(afresh, { kind: 'message', at: w.clock.t, authenticated: true, read: { ...TAP, repair: 'the socket sparks', repair_kind: 'electrical' } });
    w.store.noteContractorThread({ reconciliation_id: 'aiar_ann', case_id: afresh, repair_at: lifeOf(w, afresh).reported_at!, to: 'ann@sparks.example' });
    w.store.step(afresh, { kind: 'contractor_asked', at: w.clock.t });
    expect(lifeOf(w, afresh)).toMatchObject({ state: 'contractor_asked', closed: false });
    expect(w.store.contractorRepairs('dsh_desk', 'ann@sparks.example')).toEqual([{ case_id: afresh, repair_at: lifeOf(w, afresh).reported_at }]);
    const never = asked(w, 'th-f', { going: true });
    expect(lifeOf(w, never).state).toBe('with_owner');
    expect(w.store.contractorRepairs('dsh_desk', JOE).map((repair) => repair.case_id).sort()).toEqual([asking, booked, declined].sort());
  });

  it('tells the owner of a new email it left once; a deleted dish takes those, and the threads it joined', () => {
    const w = world();
    asked(w, 'th-tap');
    claimed(w, 'th-new');
    expect(w.store.noteContractorUnplaced('dsh_desk', 'work', 'mail:j9')).toBe(true);
    expect(w.store.noteContractorUnplaced('dsh_desk', 'work', 'mail:j9')).toBe(false);
    expect(w.store.noteContractorUnplaced('dsh_other', 'work', 'mail:j9')).toBe(true);
    w.store.forgetDish('dsh_desk');
    expect(w.db.prepare('SELECT dish_id FROM ai_automation_contractor_unplaced').all()).toEqual([{ dish_id: 'dsh_other' }]);
    expect(w.store.contractorThreadOf('th-new')).toBeNull();
    expect(w.store.holderOf('th-new')).toBeNull();
  });

  it('a table its third part made, before the column was, takes it: each thread there is Recued\'s own', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    dbs.push(db);
    ensureChatSchema(db);
    db.exec(`CREATE TABLE ai_automation_case_threads (reconciliation_id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE, dish_id TEXT NOT NULL, thread_key TEXT UNIQUE,
      repair_at INTEGER NOT NULL, contractor_key TEXT NOT NULL, created_at INTEGER NOT NULL)`);
    const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => NOW);
    const held = store.claimSync({ thread_key: 'th-tap', dish_id: 'dsh_desk', sender: 'sam@mail.example', slug: 'work', thread_id: 'th-tap' }).case;
    store.noteContractorThread({ reconciliation_id: 'aiar_1', case_id: held.case_id, repair_at: NOW, to: JOE });
    store.contractorThreadLanded('aiar_1', 'th-joe');
    expect(store.contractorThreadOf('th-joe')).toMatchObject({ case_id: held.case_id, by_address: false });
    // A second start finds the column there.
    expect(() => createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => NOW)).not.toThrow();
  });
});
