import { isPromptModelIssue, promptModelRecoveryLink, type PromptSchedule } from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import type Database from 'better-sqlite3';
import type { EventBus } from './events/bus.js';
import type { PromptSchedules } from './prompt-schedules.js';
import { PUSH_GRACE_MS, settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';
import { promptScheduleTellsRun } from './prompt-schedule-done.js';
import type { PromptScheduleFailedAction } from './prompt-schedule-failed-action.js';
import { promptLookupFailed } from './prompt-schedule-outcome.js';
import { createPromptScheduleHealthStore, currentPromptQueueIssue, promptScheduleHealthStamp,
  promptScheduleNoticeId, type PromptScheduleFailureNotice, type PromptScheduleHealthSnapshot } from './prompt-schedule-health.js';

type FailureKind = PromptScheduleFailureNotice['episode_kind'];
/** A run to tell its owner of. One whose lookup failed, though it gave its answer, is told by that answer where the answer is
 *  sent, and by this notice, as before, where it is not. */
const failed = (db: Database.Database, schedule: PromptSchedule): boolean => {
  const outcome = schedule.last_outcome;
  return outcome?.status === 'failed' || outcome?.status === 'interrupted'
    || outcome?.status === 'needs_attention' && outcome.reason === 'tool_failed'
    || promptLookupFailed(outcome) && !(schedule.last_turn_id && promptScheduleTellsRun(db, schedule.schedule_id, schedule.last_turn_id));
};
/** 2026-12-25 — what failed, in the message that is sent: the action by its name, and the error's own words
 *  (`prompt-schedule-failed-action.ts`). It said only that the request "reported a failure or an interrupted run". */
const failedActionText = (subject: string, action: PromptScheduleFailedAction | undefined): string => {
  const check = 'Open its conversation and check what was done before you ask for it again.';
  if (action === undefined || (action.title === undefined && action.why === undefined && action.unknown !== true)) {
    return `${subject} did not finish. ${check}`;
  }
  const what = action.title === undefined ? 'one of its actions' : `“${action.title}”`;
  return action.unknown === true
    ? `${subject} started ${what}, and Recued can't tell whether it finished. ${check}`
    : `${subject} tried ${what}, and it ended with an error${action.why === undefined ? '.' : `: ${action.why}`} ${check}`;
};
export const promptScheduleFailureMessage = (
  notice: PromptScheduleFailureNotice, title?: string, publicBaseUrl?: string | null, action?: PromptScheduleFailedAction,
): { message: NotificationMessage; hash: string } => {
  const label = title?.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160);
  const subject = label ? `“${label}”` : 'A scheduled prompt';
  if (notice.episode_kind === 'run' && isPromptModelIssue(notice.model_issue)) {
    const hash = promptModelRecoveryLink(notice.model_issue);
    const reason = {
      account_limit: 'The AI account reached its usage limit. Review the account in Connections.',
      reconnect: 'The AI account needs sign-in. Open Connections to renew access.',
      daily_limit: 'The model reached its daily token limit. It resets at midnight UTC. Review the limit in AI / Models.',
      mixed: 'The selected models need sign-in or have reached usage limits. Review them in AI / Models.',
    }[notice.model_issue];
    return { hash, message: { title: 'Scheduled prompt needs AI access',
      text: `${subject} could not finish. ${reason} Check completed actions before retrying.`,
      ...(publicBaseUrl ? { link_url: `${publicBaseUrl.replace(/\/+$/, '')}/${hash}` } : {}) } };
  }
  const hash = `#chat/session/${encodeURIComponent(notice.session_id)}`
    + (notice.episode_kind === 'run' && notice.plan_id ? `/plan/${encodeURIComponent(notice.plan_id)}`
      : notice.episode_kind === 'run' && notice.message_id ? `/answer/${encodeURIComponent(notice.message_id)}` : '');
  return { hash, message: { title: 'Scheduled prompt needs attention',
    text: notice.episode_kind === 'admission'
      ? `Recued could not confirm that ${label ? `“${label}”` : 'a scheduled prompt'} was queued. Open its conversation to review the schedule. Recued will check again while it is active.`
      : failedActionText(subject, action),
    ...(publicBaseUrl ? { link_url: `${publicBaseUrl.replace(/\/+$/, '')}/${hash}` } : {}) } };
};

/** One passive worker, separate from clock admission. Persist history before
 * claiming one best-effort push per failure episode. Recovery is silent. */
export const createPromptScheduleAlertRuntime = (deps: {
  db: Database.Database;
  schedules: Pick<PromptSchedules, 'get' | 'isFailureCurrent' | 'failedAction'>;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  events?: Pick<EventBus, 'subscribe' | 'unsubscribe'>;
  canRun?: () => boolean;
  isQuiet: (at: number) => boolean;
  getPublicBaseUrl?: () => string | null;
  now?: () => number;
  intervalMs?: number;
}) => {
  const state = createPromptScheduleHealthStore(deps.db), now = deps.now ?? Date.now;
  const seen = new Map<string, string>(), versions = new Map<string, number>(), checkedVersions = new Map<string, number>();
  let sessions = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let running: Promise<void> | undefined, pushing: Promise<void> | undefined;
  let stopped = false;
  const subscriber = {};
  const available = () => !stopped && deps.canRun?.() !== false;
  deps.events?.subscribe(subscriber, { kinds: ['chat.session_changed', 'chat.plan_proposed', 'chat.plan_resolved',
    'chat.tool_call_completed', 'chat.message_complete'] }, event => {
    if ('session_id' in event && sessions.has(event.session_id)) {
      versions.set(event.session_id, (versions.get(event.session_id) ?? 0) + 1);
    }
  });
  type Observation = { row: PromptScheduleHealthSnapshot; title?: string; kind?: FailureKind; recovered: boolean; failureKey?: string };
  const read = async (id: string): Promise<Observation | undefined> => {
    if (!available()) return;
    const row = state.get(id); if (!row) return;
    const queueIssue = currentPromptQueueIssue(row);
    const version = versions.get(row.session_id) ?? 0;
    let schedule: PromptSchedule | undefined;
    try {
      if (queueIssue || row.turn_id && ['completed', 'failed', 'interrupted'].includes(row.status ?? '')) {
        schedule = await deps.schedules.get(id);
      }
    }
    catch (error) {
      // A failed queue turn remains an observable failure even if its request
      // can no longer be decrypted. Never expose the error to a notification.
      if (!queueIssue && !state.unresolvedSignal(id, row.turn_id, false)
        && !['failed', 'interrupted'].includes(row.status ?? '')) throw error;
    }
    const runFailed = schedule ? failed(deps.db, schedule) : ['failed', 'interrupted'].includes(row.status ?? '');
    const finished = !runFailed && schedule?.last_outcome?.status === 'finished';
    let olderFailure = state.unresolvedSignal(id, row.turn_id, finished);
    if (olderFailure && !await deps.schedules.isFailureCurrent(olderFailure)) olderFailure = undefined;
    // A run still at work is not read for its outcome above, but a notice of what failed in it says which request it is.
    const title = schedule?.title ?? (olderFailure ? await deps.schedules.get(id).then(saved => saved.title, () => undefined) : undefined);
    if (!available()) return;
    const current = state.get(id);
    if (!current || promptScheduleHealthStamp(current) !== promptScheduleHealthStamp(row)
      || (versions.get(row.session_id) ?? 0) !== version) return;
    return { row, ...(title === undefined ? {} : { title }),
      ...(queueIssue ? { kind: 'admission' as const } : olderFailure || runFailed ? { kind: 'run' as const } : {}),
      ...(olderFailure ? { failureKey: olderFailure.failure_key } : {}),
      recovered: !olderFailure && finished };
  };
  const observe = (value: Observation): void => {
    if (!currentPromptQueueIssue(value.row)) state.resolve(value.row.schedule_id, 'admission');
    if (value.kind) state.open(value.row.schedule_id, value.kind, now());
    else if (value.recovered) state.resolve(value.row.schedule_id);
    if (value.failureKey) state.attachSignal(value.row.schedule_id, value.failureKey);
  };
  const tick = (): Promise<void> => {
    if (!available()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      // One metadata read for the saved schedules (the service caps them at
      // 200). Decrypt outcomes only for changed rows or recorded Chat events.
      const rows = state.snapshot(), currentIds = new Set(rows.map(row => row.schedule_id));
      sessions = new Set(rows.map(row => row.session_id));
      for (const id of seen.keys()) if (!currentIds.has(id)) seen.delete(id);
      for (const id of versions.keys()) if (!sessions.has(id)) { versions.delete(id); checkedVersions.delete(id); }
      const observations = new Map<string, Observation>();
      for (const signal of state.unseen()) {
        if (!available()) return;
        let currentFailure = false;
        try {
          currentFailure = await deps.schedules.isFailureCurrent(signal);
          if (!available()) return;
          if (!currentFailure) { state.observeSignal(signal, now(), false, false); continue; }
          const value = await read(signal.schedule_id); if (!value || !available()) continue;
          observe(value);
          state.observeSignal(signal, now(), value.recovered, true);
        } catch {
          // A corrupt request must not trap later failure signals behind it.
          // Its already-recorded action failure can still get a generic notice.
          if (currentFailure && available()) try { state.observeSignal(signal, now(), false, true); } catch { /* Local storage remains unavailable. */ }
        }
      }
      for (const row of rows) {
        if (!available()) return;
        const stamp = promptScheduleHealthStamp(row), version = versions.get(row.session_id) ?? 0;
        if (seen.get(row.schedule_id) === stamp && checkedVersions.get(row.session_id) === version) continue;
        try {
          const value = await read(row.schedule_id); if (!value || !available()) continue;
          observe(value); observations.set(row.schedule_id, value);
          seen.set(row.schedule_id, stamp); checkedVersions.set(row.session_id, version);
        } catch { /* A corrupt request cannot prevent checking the next one. */ }
      }
      let delivered = 0;
      for (const notice of state.pending()) {
        if (!available()) return;
        if (notice.history_recorded && (deps.isQuiet(now()) || delivered >= 10)) continue;
        try {
          const value = observations.get(notice.schedule_id) ?? await read(notice.schedule_id);
          if (!value || !available()) continue;
          observe(value);
          if (!value.kind || value.kind !== notice.episode_kind) continue;
          // A failure that cannot be read is told as before, with no name and no reason.
          const action = notice.episode_kind === 'run' ? await deps.schedules.failedAction(notice).catch(() => undefined) : undefined;
          // ⛔ The history keeps the action's name and never the error's words: its lines are not sealed, and those can
          //   carry what the conversation is about.
          const { why: _sentOnly, ...named } = action ?? {};
          const { message, hash } = promptScheduleFailureMessage(notice, value.title, deps.getPublicBaseUrl?.(), named);
          const activity_id = promptScheduleNoticeId(notice);
          if (!notice.history_recorded) {
            await deps.auditLog.logActivity({ activity_id, timestamp: notice.notice_at,
              action: 'notification_fired', target: notice.schedule_id, detail: JSON.stringify({ ...message, link_url: message.link_url ?? hash }) });
            if (!available() || !state.recordHistory(notice)) continue;
          }
          if (delivered >= 10 || deps.isQuiet(now()) || !available()) continue;
          // History may yield while the owner removes, pauses or fixes a run.
          // Read its current state again immediately before the atomic claim.
          const fresh = await read(notice.schedule_id); if (!fresh || !available()) continue;
          observe(fresh);
          if (!fresh.kind || fresh.kind !== notice.episode_kind || deps.isQuiet(now()) || !state.claim(notice, now())) continue;
          const currentMessage = promptScheduleFailureMessage(notice, fresh.title, deps.getPublicBaseUrl?.(), action);
          delivered += 1;
          const push = (async () => deps.notifier.notify(currentMessage.message, undefined,
            { persisted_activity_id: activity_id, ui_link_url: currentMessage.hash }))();
          pushing = push;
          try { await push; } catch { /* History is durable; a claimed push is not replayed. */ }
          finally { pushing = undefined; }
        } catch { /* Leave unclaimed history/delivery pending for another check. */ }
      }
    })().catch(() => { if (!stopped) console.warn('[scheduled prompt alerts] local state or history is unavailable; checking again later'); })
      .finally(() => { running = undefined; });
    return running;
  };
  return {
    tick,
    start(): void {
      if (timer || stopped) return;
      timer = setInterval(() => { void tick(); }, deps.intervalMs ?? 60_000); timer.unref(); void tick();
    },
    async stop(): Promise<void> {
      stopped = true; if (timer) clearInterval(timer); timer = undefined;
      deps.events?.unsubscribe(subscriber);
      if (running) await settleWithin(running, pushing ? PUSH_GRACE_MS : STOP_GRACE_MS);
    },
  };
};
