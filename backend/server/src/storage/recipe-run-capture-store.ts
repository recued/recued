/** Process-local, encrypted capture reviews. Scheduled failures can reopen a
 * review from the schedule's retained candidate. */
import { randomUUID } from 'node:crypto';
import { RpcError, RECIPE_RUN_CAPTURE_LIMITS as LIMIT, parseRecipeRegressionCases,
  type RecipeRunCaptureRequest, type RecipeRunCaptureSummary, type RecipeRunCaptureRead,
  type RecipeRunCaptureImport, type RecipeRunCaptureResult, type RecipeRegressionSave,
  type RecipeRegressionRead } from '@recued/contracts';
import { buildRecipeRunCaptureDraft, copyRecipeCaptureJson, capturedRecipeDigest,
  type RecipeRunCaptureInput, type ExecutionResult } from '@recued/engine';
import type { PreapprovalCodec } from './preapproval-codec.js';
import type { RecipeRegressionStore } from './recipe-regression-store.js';
import type { InternalExecuteOverrides } from '../types.js';
import type { RetainedScheduleFailure } from './schedule-failure-tests.js';
interface Entry {
  actor: string; summary: RecipeRunCaptureSummary; encrypted: string;
  expiry?: ReturnType<typeof setTimeout>; importing?: boolean;
  retained?: RetainedScheduleFailure;
  pending?: { id: string; digest: string; encrypted: string };
}
const unavailable = (message: string): never => { throw new RpcError('not_found',message,404); };
/** D-402 slice C (§8.3) — why a trial that stopped, failed or was declined is no saved test. */
export const TRIAL_NOT_FINISHED = 'The trial did not finish, so it is no saved test. Try the recipe again once it works.';
export const createRecipeRunCaptureStore = (codec: PreapprovalCodec,suites: RecipeRegressionStore,now = Date.now) => {
  const entries = new Map<string,Entry>(); let active = 0;
  const key = (actor: string, id: string): string => JSON.stringify([actor, id]);
  const entryKey = (entry: Entry): string => key(entry.actor, entry.summary.capture_id);
  const purge = (): void => {
    for (const [id, entry] of entries) {
      if (entry.summary.expires_at > now() && (!entry.retained || entry.retained.current())) continue;
      clearTimeout(entry.expiry);
      entries.delete(id);
    }
  };
  const check = (owner: () => void): void => { owner(); codec.assertUnlocked(); };
  const current = (id: string,actor: string,owner: () => void): Entry => {
    check(owner); purge(); const entry = entries.get(key(actor, id));
    if (!entry) return unavailable('The capture expired, was removed, or belongs to another paired client.');
    return entry;
  };
  const live = (entry: Entry,owner: () => void): void => {
    check(owner); if (entries.get(entryKey(entry)) !== entry || entry.summary.expires_at <= now()) unavailable('The capture expired or was removed.');
    if (entry.retained && !entry.retained.current()) unavailable('This schedule no longer keeps that failed run.');
  };
  const expire = (entry: Entry): void => {
    const id = entryKey(entry);
    entry.expiry = setTimeout(() => { if (entries.get(id) === entry) entries.delete(id); }, LIMIT.ttl_ms);
    entry.expiry.unref();
  };
  const retain = (entry: Entry,encrypted: string,pending?: Entry['pending']): void => {
    let retained = Buffer.byteLength(encrypted) + Buffer.byteLength(pending?.encrypted ?? '');
    for (const other of entries.values()) if (other !== entry) retained += Buffer.byteLength(other.encrypted) + Buffer.byteLength(other.pending?.encrypted ?? '');
    if (retained > LIMIT.retained_bytes) throw new RpcError('capture_limit','Temporary capture storage is full. Remove unused captures first.',409);
    entry.encrypted = encrypted; entry.pending = pending;
  };
  const summary = (entry: Entry): RecipeRunCaptureSummary => structuredClone(entry.summary);
  const read = async (id: string,actor: string,owner: () => void): Promise<RecipeRunCaptureRead> => {
    const entry = current(id,actor,owner);
    if (entry.summary.state !== 'ready') return { capture: summary(entry),draft: null };
    const encrypted = entry.encrypted, draft = await codec.open(encrypted); live(entry,owner);
    if (entry.encrypted !== encrypted || entry.summary.state !== 'ready') throw new RpcError('capture_conflict','Capture changed while loading.',409);
    return { capture: summary(entry),draft: draft as RecipeRunCaptureRead['draft'] };
  };
  return {
    codec,
    prepare(request: RecipeRunCaptureRequest,actor: string,owner: () => void): RecipeRunCaptureSummary {
      check(owner); purge(); if (entries.size >= LIMIT.entries) throw new RpcError('capture_limit','Keep at most 32 temporary captures.',409);
      const encrypted = codec.sealSync(copyRecipeCaptureJson(request)); check(owner);
      const created_at = now(), entry: Entry = { actor,encrypted: '',summary: { capture_id: randomUUID(),recipe_id: request.recipe_id,
        created_at,expires_at: created_at + LIMIT.ttl_ms,state: 'prepared' } };
      retain(entry,encrypted); entries.set(entryKey(entry),entry); expire(entry);
      return summary(entry);
    },
    list(recipeId: string,actor: string,owner: () => void) {
      check(owner); purge(); return { captures: [...entries.values()].filter(entry => entry.actor === actor && entry.summary.recipe_id === recipeId)
        .map(summary).sort((a,b) => b.created_at - a.created_at) };
    },
    read,
    openScheduled(retained: RetainedScheduleFailure, actor: string, owner: () => void): Promise<RecipeRunCaptureRead> {
      check(owner); purge();
      if (!retained.current()) return unavailable('This schedule no longer keeps that failed run.');
      const id = key(actor, retained.capture_id);
      if (!entries.has(id)) {
        if (entries.size >= LIMIT.entries) throw new RpcError('capture_limit', 'Keep at most 32 temporary captures.', 409);
        const entry: Entry = {
          actor, encrypted: '', retained,
          summary: { capture_id: retained.capture_id, recipe_id: retained.recipe_id, run_id: retained.run_id,
            created_at: retained.created_at, expires_at: now() + LIMIT.ttl_ms, state: 'ready', run_outcome: 'failed', scheduled: true },
        };
        retain(entry, retained.encrypted);
        entries.set(id, entry);
        expire(entry);
      }
      return read(retained.capture_id, actor, owner);
    },
    remove(id: string,actor: string,owner: () => void): { deleted: true } {
      const entry = current(id,actor,owner);
      if (entry.summary.state === 'running') throw new RpcError('capture_conflict','Wait for the run to finish before removing its capture.',409);
      clearTimeout(entry.expiry); entries.delete(entryKey(entry)); return { deleted: true };
    },
    async run(id: string,actor: string,owner: () => void,
      execute: (request: RecipeRunCaptureRequest,observer: NonNullable<InternalExecuteOverrides['regression_capture']>) => Promise<RecipeRunCaptureResult['execution']>): Promise<RecipeRunCaptureResult> {
      const entry = current(id,actor,owner);
      if (entry.summary.state !== 'prepared') throw new RpcError('capture_started','This capture already started. Reload captured runs to recover it; starting it again is refused.',409);
      if (active >= LIMIT.active) throw new RpcError('capture_limit','Wait for a captured run to finish; at most two can run at once.',409);
      entry.summary.state = 'running'; active++;
      let input: RecipeRunCaptureInput | undefined, observed: ExecutionResult | undefined, reason = '';
      const stopRecording = (error: unknown): void => { input = undefined; observed = undefined; reason = error instanceof Error ? error.message : 'Capture unavailable.'; };
      const observe = (copy: () => void): void => { if (reason) return; try { live(entry,owner); copy(); } catch (error) { stopRecording(error); } };
      // Drop recording copies promptly on lock, revocation or expiry while the
      // ordinary recipe continues under its own existing execution controls.
      const recordingWatch = setInterval(() => { try { live(entry,owner); } catch (error) { stopRecording(error); } },100); recordingWatch.unref();
      try {
        const opened = await codec.open(entry.encrypted); live(entry,owner);
        const request = opened as RecipeRunCaptureRequest;
        // Forget the prepared settings as soon as dispatch owns the request.
        entry.encrypted = '';
        const execution = await execute(request,{
          input: value => observe(() => { input = copyRecipeCaptureJson(value); }),
          result: value => observe(() => { observed = copyRecipeCaptureJson({ ...value,output: { render: [],sidebar: [] } }); }),
        });
        entry.summary.run_id = execution.run_id;
        entry.summary.run_outcome = execution.awaiting_approval ? 'held' : execution.awaiting_peer ? 'waiting'
          : execution.run_terminated ? 'terminated' : observed?.trigger_skipped ? 'skipped' : execution.success ? 'passed' : 'failed';

        if (execution.awaiting_approval || execution.awaiting_peer || execution.run_terminated) reason = 'Held, skipped and terminated runs are incomplete; their capture cannot be imported.';
        if (!reason && input && observed) {
          const abort = new AbortController();
          const timeout = setTimeout(() => abort.abort(new Error('Capture replay exceeded 10 seconds.')),10_000); timeout.unref();
          const watch = setInterval(() => { try { live(entry,owner); } catch (error) { abort.abort(error); } },100); watch.unref();
          try {
            const draft = await buildRecipeRunCaptureDraft(id,input,observed,abort.signal); live(entry,owner);
            const encrypted = await codec.seal(draft); live(entry,owner); retain(entry,encrypted); entry.summary.state = 'ready';
          } catch (error) { reason = error instanceof Error ? error.message : 'Capture replay failed.'; }
          finally { clearTimeout(timeout); clearInterval(watch); }
        }
        if (entry.summary.state !== 'ready') { entry.encrypted = ''; entry.summary.state = 'unavailable'; entry.summary.reason = reason || 'The recipe did not reach the capture boundary.'; }
        return { execution,capture: summary(entry) };
      } catch (error) {
        entry.encrypted = ''; entry.summary.state = 'unavailable'; entry.summary.reason = 'The run did not return a capture. It may have run; check Logs before starting another run.';
        throw error;
      } finally { clearInterval(recordingWatch); active--; input = undefined; observed = undefined; }
    },
    /** D-402 slice C (§8.3) — a trial of a draft (`recipe.try`), recorded as it runs and across its
     *  approvals. A held run reports the steps before its hold, and each resume the steps from the
     *  held one on (the resumer hands each the same recorder, kept by `browser-trials.ts`). Once the
     *  run settles, the parts are joined, each step's latest log kept in the order steps first ran,
     *  into one capture of the recipe the owner tried, for the owner to keep as its saved test once
     *  the recipe is saved. Only a trial that worked is one: a stopped or failed one tests nothing the
     *  owner wants. Not counted against the captured runs that may run at once, since a trial waits
     *  on the owner, not on work; kept while it waits, and for the capture's time once it settles. */
    trial(recipe_id: string,actor: string,owner: () => void) {
      check(owner); purge(); if (entries.size >= LIMIT.entries) throw new RpcError('capture_limit','Keep at most 32 temporary captures.',409);
      const created_at = now(), entry: Entry = { actor,encrypted: '',summary: { capture_id: randomUUID(),recipe_id,
        created_at,expires_at: created_at + LIMIT.ttl_ms,state: 'running',trial: true } };
      const keep = (): void => {
        clearTimeout(entry.expiry); entry.summary.expires_at = now() + LIMIT.ttl_ms;
        expire(entry);
      };
      entries.set(entryKey(entry),entry); keep();
      let input: RecipeRunCaptureInput | undefined, reason = ''; const parts: ExecutionResult[] = [];
      let settle!: (capture: RecipeRunCaptureSummary) => void;
      const done = new Promise<RecipeRunCaptureSummary>(resolve => { settle = resolve; });
      const unavailable = (why: string): void => {
        entry.encrypted = ''; entry.summary.state = 'unavailable'; entry.summary.reason = why; settle(summary(entry));
      };
      const finish = async (): Promise<void> => {
        if (entries.get(entryKey(entry)) !== entry) { settle(summary(entry)); return; }
        const last = parts.at(-1);
        if (reason || !input || !last) { unavailable(reason || 'The recipe did not reach the capture boundary.'); return; }
        if (!last.success) { unavailable(TRIAL_NOT_FINISHED); return; }
        const logs = new Map<string,ExecutionResult['steps'][number]>();
        for (const part of parts) for (const log of part.steps) logs.set(log.id,log);
        const abort = new AbortController();
        const timeout = setTimeout(() => abort.abort(new Error('Capture replay exceeded 10 seconds.')),10_000); timeout.unref();
        try {
          const draft = await buildRecipeRunCaptureDraft(entry.summary.capture_id,input,{ ...last,steps: [...logs.values()] },abort.signal);
          live(entry,owner); const encrypted = await codec.seal(draft); live(entry,owner);
          retain(entry,encrypted); entry.summary.state = 'ready'; keep(); settle(summary(entry));
        } catch (error) { unavailable(error instanceof Error ? error.message : 'Capture replay failed.'); }
        finally { clearTimeout(timeout); }
      };
      const recorder: NonNullable<InternalExecuteOverrides['regression_capture']> = {
        input: value => {
          if (input !== undefined || reason) return;
          try { input = copyRecipeCaptureJson(value); } catch (error) { reason = error instanceof Error ? error.message : 'Capture unavailable.'; }
        },
        result: value => {
          try { parts.push(copyRecipeCaptureJson({ ...value,output: { render: [],sidebar: [] } })); }
          catch (error) { reason = error instanceof Error ? error.message : 'Capture unavailable.'; }
          entry.summary.run_outcome = value.awaiting_approval ? 'held' : value.awaiting_peer ? 'waiting'
            : value.trigger_skipped ? 'skipped' : value.success ? 'passed' : 'failed';
          if (value.awaiting_approval || value.awaiting_peer) { keep(); return; }
          void finish();
        },
        // Ended at its hold (declined, its approval unable to act, or expired): no part reports again.
        ended: () => {
          if (entry.summary.state !== 'running') return;
          entry.summary.run_outcome = 'failed'; unavailable(TRIAL_NOT_FINISHED);
        },
      };
      return { capture: summary(entry),current: (): RecipeRunCaptureSummary => summary(entry),recorder,done,
        bind: (run_id: string): void => { entry.summary.run_id = run_id; } };
    },
    async import(request: RecipeRunCaptureImport,actor: string,owner: () => void): Promise<RecipeRegressionRead> {
      request = copyRecipeCaptureJson(request); const entry = current(request.capture_id,actor,owner), intent = capturedRecipeDigest(request);
      if (entry.importing) throw new RpcError('capture_conflict','Wait for this captured-case import to finish.',409);
      entry.importing = true;
      try {
      const checked = (): void => live(entry,owner);
      if (entry.pending?.id === request.request_id) {
        if (entry.pending.digest !== intent) throw new RpcError('capture_conflict','That import request ID already names different test edits.',409);
        const pending = entry.pending, saved = await codec.open(pending.encrypted); checked();
        if (entry.pending !== pending) throw new RpcError('capture_conflict','Another import changed while loading.',409);
        return await suites.save(saved as RecipeRegressionSave,checked);
      }
      const opened = await read(request.capture_id,actor,owner); checked();
      if (!opened.draft || opened.draft.recipe_digest !== request.recipe_digest || request.reviewed !== true) throw new RpcError('capture_conflict','Load and review this exact capture before importing.',409);
      const latest = await suites.read(entry.summary.recipe_id,undefined,checked); checked();
      if (latest.head_revision !== request.expected_revision) throw new RpcError('conflict','Saved tests changed. Reload before importing the capture.',409);
      const test = parseRecipeRegressionCases([request.case])[0]!;
      if (test.id !== request.capture_id) throw new RpcError('bad_request','Keep the captured case ID when editing the test.',400);
      if (latest.version?.suite.cases.some(item => item.id === test.id)) throw new RpcError('capture_conflict','This capture is already in the latest suite. Edit it in Saved recipe tests.',409);
      const saved: RecipeRegressionSave = { recipe_id: entry.summary.recipe_id,expected_revision: request.expected_revision,request_id: request.request_id,
        suite: { title: latest.version?.suite.title ?? 'Captured recipe tests',baseline: latest.version?.suite.baseline ?? opened.draft.recipe,
          cases: [...latest.version?.suite.cases ?? [],test] } };
      // Validate through the existing store, including byte/case limits. Retain
      // the exact pending write so a lost reply retries the same CAS operation.
      const encrypted = await codec.seal(saved); checked();
      retain(entry,entry.encrypted,{ id: request.request_id,digest: intent,encrypted });
      return await suites.save(saved,checked);
      } finally { entry.importing = false; }
    },
  };
};
export type RecipeRunCaptureStore = ReturnType<typeof createRecipeRunCaptureStore>;
