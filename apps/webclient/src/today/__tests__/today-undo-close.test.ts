/** D-343 §10.64 (2026-12-24; the owner: "yes go ahead", to a button that opens a bill or a reminder again) — a wrong Done or
 *  Cancel in Today is undone beside the notice that tells of it. The bill is back in the list as it was, and the notice names
 *  each day whose record said that it was done. */
import { RECUED_BUILTIN_SOURCE_ID, type SourceRegistration, type WorkEntity } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';
import { reopenedWords } from '../../data/commitment-reopened.js';
import { renderToday, todayWindow } from '../../data/today-view.js';
import { createTodayController, type TodayCallers } from '../today-controller.js';

const now = new Date(2026, 9, 18, 12).getTime(); const { before } = todayWindow(now);
type Promise_ = Extract<WorkEntity, { _kind: 'commitment' }>;
const bill = (id: string, source_id: string): Promise_ => ({ source_id, sync_state: 'live', conflict_policy: 'source_wins',
  last_seen_at: now, created_at: now, updated_at: now, _kind: 'commitment', id, statement: `Pay ${id}`, promised_for_at: before - 3_600_000, promised_at: now,
  direction: 'outbound', lifecycle_state: 'pending', due_status: 'due_soon', expiry_policy: 'escalate_overdue', state_changed_at: now,
  lifecycle_changed_at: now, due_status_changed_at: now, derivation: 'user_declared', blocks_task_ids: [], blocks_project_ids: [] });
const own = RECUED_BUILTIN_SOURCE_ID('commitment');
const source = (id: string): SourceRegistration => ({ id, top_tier_kind: 'commitment', source_kind: id === own ? 'builtin' : 'connector', source_label: id, write_capable: true, registered_at: 1 } as SourceRegistration);

const setup = (wired = true) => {
  const rows = [bill('acme', own), bill('water', own), bill('ticket', 'jira.commitment')];
  const set = (id: string, lifecycle_state: Promise_['lifecycle_state']) => { const row = rows.find(one => one.id === id)!; row.lifecycle_state = lifecycle_state; return { entity: { ...row } }; };
  const close = vi.fn(async ({ id, outcome }: { id: string; outcome: 'fulfill' | 'cancel' }) => set(id, outcome === 'fulfill' ? 'fulfilled' : 'cancelled'));
  const reopen = vi.fn(async ({ id }: { id: string }): Promise<{ entity: Promise_; days_corrected?: readonly string[] }> => set(id, 'pending'));
  const callers = { workEntitySourceListCaller: async () => ({ sources: [source(own), source('jira.commitment')] }),
    workEntityListCaller: async ({ kind }: { kind: string }) => { const open = kind === 'commitment' ? rows.filter(row => row.lifecycle_state === 'pending').map(row => ({ ...row })) : []; return { entities: open, total: open.length }; },
    collectionListInstancesCaller: async () => ({ instances: [] }), commitmentCloseCaller: close, ...(wired ? { commitmentReopenCaller: reopen } : {}) } as unknown as TodayCallers;
  const focusTask = vi.fn(); const refreshActive = vi.fn();
  const controller = createTodayController({ callers, now: () => now, render: () => {}, isDisposed: () => false, isActive: () => true,
    refreshActive, focusTask, ownsFocus: () => true, actionAttr: 'data-action', errMessage: error => (error as Error).message });
  const listed = () => controller.snapshot()!.items.flatMap(item => item.commitmentId ? [item.commitmentId] : []).sort();
  const shut = async (id: string, outcome: 'fulfill' | 'cancel' = 'fulfill') => controller.closeCommitment(controller.snapshot()!.items.find(item => item.commitmentId === id)!.key, outcome);
  const html = () => renderToday(controller.snapshot(), false, 'data-action', undefined, undefined, { canComplete: false, canReschedule: false, edit: null, notice: controller.notice(),
    error: controller.error(), canCloseCommitment: true, commitmentBusy: controller.busy(), undoDismissal: controller.undoDismissal(), canUndoClose: controller.canUndoClose() });
  const undo = () => /<button[^>]*data-action="today-commitment-reopen"[^>]*>/u.exec(html())?.[0];
  return { controller, set, reopen, refreshActive, focusTask, listed, shut, undo };
};

describe('a wrong Done in Today is undone', () => {
  it.each(['fulfill', 'cancel'] as const)('after %s, by the notice that tells of it, once', async outcome => {
    const s = setup(); await s.controller.load(() => true); expect(s.undo()).toBeUndefined();
    await s.shut('acme', outcome); expect(s.listed()).toEqual(['ticket', 'water']); expect(s.undo()).toBeDefined();
    s.reopen.mockImplementationOnce(async ({ id }) => ({ ...s.set(id, 'pending'), days_corrected: ['2026-10-18'] }));
    await s.controller.undoClose();
    expect(s.reopen).toHaveBeenCalledWith({ id: 'acme' }); expect(s.controller.notice()).toBe('“Pay acme” is open again. Your record of Sun 18 Oct 2026 now says it was skipped.');
    expect(s.undo()).toBeUndefined(); expect(s.focusTask).toHaveBeenLastCalledWith('[data-today-task-notice]'); expect(s.refreshActive).toHaveBeenCalledTimes(2);
    await s.controller.load(() => true); expect(s.listed()).toEqual(['acme', 'ticket', 'water']);
    await s.controller.undoClose(); expect(s.reopen).toHaveBeenCalledTimes(1);
  });

  it('the last one closed, and none from another app or once something else was done', async () => {
    const s = setup(); await s.controller.load(() => true);
    await s.shut('acme'); await s.shut('water'); await s.controller.undoClose(); expect(s.reopen.mock.calls).toEqual([[{ id: 'water' }]]);
    await s.shut('ticket'); expect(s.controller.notice()).toBe('Done “Pay ticket”.'); expect(s.undo()).toBeUndefined();
    await s.controller.load(() => true); await s.shut('water'); expect(s.undo()).toBeDefined(); s.controller.reset(); expect(s.undo()).toBeUndefined();
    const older = setup(false); await older.controller.load(() => true); await older.shut('acme'); expect(older.undo()).toBeUndefined();
  });

  it('says why one stays closed, or was not confirmed, and can be pressed again', async () => {
    const s = setup(); await s.controller.load(() => true); await s.shut('acme');
    s.reopen.mockRejectedValueOnce(new Error('Old boiler is no longer in use, so this stays closed.')); await s.controller.undoClose();
    expect(s.controller.error()).toBe('Old boiler is no longer in use, so this stays closed.'); expect(s.controller.notice()).toBe('Done “Pay acme”.');
    expect(s.focusTask).toHaveBeenLastCalledWith('[data-today-task-error]'); expect(s.undo()).toBeDefined();
    s.reopen.mockResolvedValueOnce({ entity: { ...bill('acme', own), lifecycle_state: 'fulfilled' } }); await s.controller.undoClose();
    expect(s.controller.error()).toBe('The server did not confirm that it is open again. Refresh Today to check it.');
    await s.controller.undoClose(); expect(s.controller.error()).toBeNull(); expect(s.controller.notice()).toBe('“Pay acme” is open again.');
  });

  it('is held while it runs, so two presses send one', async () => {
    const s = setup(); await s.controller.load(() => true); await s.shut('acme'); let answer!: () => void;
    s.reopen.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve({ entity: bill('acme', own) }); }));
    const first = s.controller.undoClose(); expect(s.undo()).toContain('disabled'); await s.controller.undoClose(); answer(); await first; expect(s.reopen).toHaveBeenCalledTimes(1);
  });

  it('answered after the page was left, says nothing on the next one', async () => {
    const s = setup(); await s.controller.load(() => true); await s.shut('acme'); let answer!: () => void; const read = s.refreshActive.mock.calls.length;
    s.reopen.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve({ entity: bill('acme', own) }); }));
    const late = s.controller.undoClose(); s.controller.reset(); answer(); await late;
    expect(s.controller.notice()).toBeNull(); expect(s.refreshActive).toHaveBeenCalledTimes(read); expect(s.controller.busy()).toBe(false);
  });
});

it('names every day it corrected', () => {
  expect(reopenedWords('Pay acme', ['2026-10-17', '2026-10-18'])).toBe('“Pay acme” is open again. Your records of Sat 17 Oct 2026 and Sun 18 Oct 2026 now say it was skipped.');
});
