/** When the page of a run approved in advance reads its run again (`approvals/run-follow.ts`). That it does so on the real page, and
 *  that a message's "Open" leads there: `e2e/preapproval.spec.ts`. */
import { RpcError, type PreapprovalInspection, type ServerEvent } from '@recued/contracts';
import { describe, expect, it } from 'vitest';
import { followRun } from '../approvals/run-follow.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';

const run = (execution_status = 'active', more: object = {}): PreapprovalInspection =>
  ({ proposal_id: 'mine', status: 'approved', execution_status, updated_at: 1, ...more }) as PreapprovalInspection;

const open = () => {
  const heard: { changed?: (event: ServerEvent) => void; back?: () => void } = {}, left: string[] = [], shown: string[] = [];
  const page = { now: run(), reading: 1 as number | undefined, reads: 0, answer: async () => run() };
  const follow = followRun({ proposalId: 'mine', settled: () => page.reading, current: () => page.now,
    read: () => { page.reads += 1; return page.answer(); },
    show: next => { page.now = next; shown.push(next.execution_status); },
    subscribe: ((kind: string, listener: (event: ServerEvent) => void) => {
      expect(kind).toBe('reviewed_run_changed'); heard.changed = listener; return () => { left.push('changes'); };
    }) as BroadcastSubscriber['on'],
    reconnect: listener => { heard.back = listener; return () => { left.push('reconnections'); }; } });
  return { page, follow, shown, left, back: () => heard.back!(),
    changed: (proposal_id = 'mine') => heard.changed!({ kind: 'reviewed_run_changed', proposal_id, cursor: 1 }) };
};
/** An answer that is still on its way. */
const later = () => { let arrive!: (answer: PreapprovalInspection) => void; const answer = new Promise<PreapprovalInspection>(done => { arrive = done; }); return { arrive, answer: () => answer }; };

describe('a run approved in advance, on its open page', () => {
  it('is read once after it changed, however often that was said, and not for another run or for nothing', async () => {
    const f = open(); f.page.answer = async () => run('running');
    await f.follow.tick(); f.changed('another'); await f.follow.tick();
    expect(f.page.reads).toBe(0);
    f.changed(); f.changed(); await f.follow.tick(); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([1, ['running']]);
  });

  it('is shown again only when something of it is different: the server\'s clock is another one each time', async () => {
    const f = open(), undo = (server_now: number, send_at = 20) => ({ mail_undo_send: { send_at, server_now } });
    f.page.now = run('active', undo(1));
    f.page.answer = async () => run('active', undo(2)); f.changed(); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([1, []]);
    f.page.answer = async () => run('active', undo(3, 30)); f.changed(); await f.follow.tick();
    // What changes without another time of change.
    f.page.now = run('in_doubt'); f.page.answer = async () => run('in_doubt', { automation_left_off: true }); f.changed(); await f.follow.tick();
    expect(f.shown).toEqual(['active', 'in_doubt']);
  });

  it('is read after the owner\'s own request has ended, not during it', async () => {
    const f = open(); f.page.answer = async () => run('running');
    f.page.reading = undefined; f.changed(); await f.follow.tick();
    expect(f.page.reads).toBe(0);
    f.page.reading = 2; await f.follow.tick();
    expect(f.shown).toEqual(['running']);
  });

  it.each([['has read it itself', 2], ['is about to', undefined]])('throws an answer away when the page %s meanwhile, and asks again', async (_what, reading) => {
    const f = open(), first = later(); f.page.answer = first.answer;
    f.changed(); const tick = f.follow.tick();
    f.page.reading = reading; f.page.now = run('succeeded'); first.arrive(run('running')); await tick;
    expect(f.shown).toEqual([]);
    f.page.reading = 2; f.page.answer = async () => run('succeeded'); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([2, []]);
  });

  it('is asked for once at a time, and again for what was said on the way', async () => {
    const f = open(), first = later(); f.page.answer = first.answer;
    f.changed(); const tick = f.follow.tick(); f.changed(); await f.follow.tick();
    expect(f.page.reads).toBe(1);
    first.arrive(run('running')); await tick;
    f.page.answer = async () => run('succeeded'); await f.follow.tick(); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([2, ['running', 'succeeded']]);
  });

  it.each([['the server is just starting', new RpcError('not_ready', 'Starting.', 503)], ['the connection was lost', new RpcError('transport', 'Gone.')]],
  )('is asked for again when %s: later, or as soon as something more is said', async (_what, failure) => {
    const f = open(), fails = async () => { throw failure; }; f.page.answer = fails;
    f.changed(); await f.follow.tick();
    for (let second = 0; second < 10; second += 1) await f.follow.tick();
    expect(f.page.reads).toBe(1);
    await f.follow.tick(); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([2, []]);
    f.page.answer = async () => run('succeeded'); f.changed(); await f.follow.tick(); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([3, ['succeeded']]);
    // Said while it was being read.
    const failed = later(); f.page.answer = () => failed.answer().then(fails);
    f.changed(); const tick = f.follow.tick(); f.changed(); failed.arrive(run()); await tick;
    f.page.answer = async () => run('partial'); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([5, ['succeeded', 'partial']]);
  });

  it('is not asked for again after the server said no, until something more is said', async () => {
    const f = open(); f.page.answer = async () => { throw new RpcError('not_found', 'There is no such run.', 404); };
    f.changed(); for (let second = 0; second < 30; second += 1) await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([1, []]);
    f.changed(); await f.follow.tick();
    expect(f.page.reads).toBe(2);
  });

  it('is read after the connection was lost, as nothing tells what was said meanwhile, and when it is due', async () => {
    const f = open(); f.page.answer = async () => run('in_doubt');
    f.back(); await f.follow.tick();
    f.page.answer = async () => run('succeeded'); await f.follow.tick(true); await f.follow.tick();
    expect([f.page.reads, f.shown]).toEqual([2, ['in_doubt', 'succeeded']]);
  });

  it('is left alone once the page is closed', async () => {
    const f = open(), first = later(); f.page.answer = first.answer;
    f.changed(); const tick = f.follow.tick(); f.follow.stop();
    first.arrive(run('succeeded')); await tick; f.changed(); await f.follow.tick(true);
    expect([f.page.reads, f.shown, f.left]).toEqual([1, [], ['changes', 'reconnections']]);
  });
});
