import type Database from 'better-sqlite3';
import { RpcError, type ChangeReminderRequest, type ReminderTiming } from '@recued/contracts';
import type { AiAutomationCaseEvent, AiAutomationCaseLife, AiAutomationCaseStep, CaseAlert, CaseMilestone, EventTrigger } from '@recued/contracts';
import { caseLinkPattern } from '@recued/warehouse-events';

export interface CaseStepSource {
  alerts: readonly CaseAlert[];
  links: readonly EventTrigger[];
}
export interface DueCaseStep {
  id: number;
  case_id: string;
  dish_id: string;
  milestone: CaseMilestone;
  minutes: number;
  due_at: number;
  trigger_id: string;
  revision: number;
  sent_at?: number|null;
  chat_session_id: string | null;
}

const matches = (rule: EventTrigger, dish: string, on: CaseMilestone): boolean =>
  rule.origin === 'user' && rule.enabled && !!rule.dish_id && rule.pattern === caseLinkPattern(dish, on);

/** Captured along with the actual case transition. No sender, message or vendor data leaves the case. */
export const createCaseSteps = (db: Database.Database, now: () => number, source?: (dish: string) => CaseStepSource | undefined) => {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_case_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL, milestone TEXT NOT NULL, minutes INTEGER NOT NULL,
    due_at INTEGER NOT NULL, trigger_id TEXT NOT NULL, revision INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ai_case_steps_due ON ai_automation_case_steps(due_at);
  CREATE INDEX IF NOT EXISTS ai_case_steps_dish ON ai_automation_case_steps(dish_id);
  CREATE INDEX IF NOT EXISTS ai_case_steps_for ON ai_automation_case_steps(case_id)`);
  if (!(db.prepare('PRAGMA table_info(ai_automation_case_steps)').all() as {name:string}[]).some(x=>x.name==='sent_at')) {
    db.exec('ALTER TABLE ai_automation_case_steps ADD COLUMN sent_at INTEGER');
  }
  const cancel = db.prepare('DELETE FROM ai_automation_case_steps WHERE case_id=? AND milestone=?');
  const add = db.prepare(`INSERT INTO ai_automation_case_steps(case_id,dish_id,milestone,minutes,due_at,trigger_id,revision)
    VALUES (?,?,?,?,?,?,?)`);
  const first = db.prepare(`SELECT s.*, c.chat_session_id FROM ai_automation_case_steps s
    JOIN ai_automation_cases c USING(case_id) WHERE due_at<=? ORDER BY due_at,id LIMIT 1`);

  const record = (caseId: string, dish: string, prev: AiAutomationCaseLife, event: AiAutomationCaseEvent, step: AiAutomationCaseStep) => {
    if (!source) return false;
    const life = step.life;
    const tasks: { on: CaseMilestone; start?: number }[] = [];
    if (event.kind === 'message' || event.kind === 'reply_sent' || life.closed || life.handed_over) cancel.run(caseId, 'no_reply');
    if (life.handed_over) cancel.run(caseId, 'before_booking');
    // An explicit stop or denial ends the chain, even though the owner now holds the case.
    if (event.kind === 'no' && (event.cause === 'denied' || event.cause === 'stopped')) return false;
    if (step.effects.includes('hand_over')) tasks.push({ on: 'handed_over' });
    if (!prev.handed_over && step.lead) tasks.push({ on: 'lead' });
    if (!prev.handed_over && step.repair) tasks.push({ on: 'repair_reported' });
    if (!life.handed_over && !prev.handed_over) {
      if (event.kind === 'reply_sent' && !life.closed && !step.stop) tasks.push({ on: 'no_reply' });
      if (life.playbook === 'support' && !prev.closed && life.closed && life.state === 'resolved') tasks.push({ on: 'resolved' });
      if (event.kind === 'booking_made' && prev.playbook === 'booking' && life.playbook === 'booking'
        && (event.run_id === undefined || prev.booking_run?.run_id === event.run_id)) {
        cancel.run(caseId, 'no_reply');
        if (prev.booking && !life.booking) cancel.run(caseId, 'before_booking');
        if (event.action === 'cancel' && prev.booking && !life.booking) {
          tasks.push({ on: 'booking_cancelled' });
        } else if (event.booking && life.booking && (prev.booking?.id !== life.booking.id || prev.booking?.start !== life.booking.start)) {
          cancel.run(caseId, 'before_booking');
          tasks.push({ on: event.action === 'book' ? 'booking_confirmed' : 'booking_moved' });
          tasks.push({ on: 'before_booking', start: life.booking.start });
        }
      }
    }
    if (!tasks.length) return false;
    const config = source(dish);
    if (!config) return false;
    let added = false;
    for (const { on, start } of tasks) {
      const notice = config.alerts.find(a => a.on === on);
      if ((on === 'no_reply' || on === 'before_booking') && !notice?.minutes) continue;
      const minutes = notice?.minutes ?? 0;
      const due = on === 'before_booking' ? (start ?? 0) - minutes * 60000 : event.at + minutes * 60000;
      if (on === 'before_booking' && due <= now()) continue;
      if (notice) {
        add.run(caseId, dish, on, minutes, due, '', 0);
        added = true;
      }
      for (const rule of config.links) if (matches(rule, dish, on)) {
        add.run(caseId, dish, on, minutes, due, rule.trigger_id, rule.lifecycle_revision ?? 0);
        added = true;
      }
    }
    return added;
  };
  // Check connected work again inside the settings transaction. A link may have appeared
  // after the browser's last read without changing the playbook version.
  const assertReviewed = (dish: string, before: readonly CaseAlert[], after: readonly CaseAlert[]) => {
    const changed = [...before, ...after].filter(a =>
      before.find(b => b.on === a.on)?.minutes !== after.find(b => b.on === a.on)?.minutes);
    if (!changed.length) return;
    const current = source?.(dish);
    if (!current || changed.some(a => current.links.some(link => matches(link,dish,a.on)))) {
      throw new RpcError('conflict','Check the connected automations and review these reminders again.',409);
    }
  };
  // Retire incompatible notices at write time. Checking only at delivery would resurrect
  // old work if the previous rule was restored before the timer fired.
  const retire = db.prepare(`DELETE FROM ai_automation_case_steps
    WHERE dish_id=? AND (trigger_id='' OR minutes>0) AND NOT EXISTS (
      SELECT 1 FROM json_each(?) alert
      WHERE json_extract(alert.value,'$.on')=milestone
        AND (sent_at IS NOT NULL OR coalesce(json_extract(alert.value,'$.minutes'),0)=minutes)
    )`);
  const retireObsolete = (dish: string, alerts: readonly CaseAlert[]) => {
    retire.run(dish,JSON.stringify(alerts));
  };
  const take = db.transaction((): DueCaseStep | null | undefined => {
    const item = first.get(now()) as DueCaseStep | undefined;
    if (!item) return undefined;
    db.prepare('DELETE FROM ai_automation_case_steps WHERE id=?').run(item.id);
    const config = source?.(item.dish_id);
    if (!config) return null;
    const alert = config.alerts.find(a => a.on === item.milestone);
    if ((!item.trigger_id || item.minutes) && (!alert || (item.sent_at == null && (alert.minutes ?? 0) !== item.minutes))) return null;
    if (item.trigger_id && !config.links.some(rule => rule.trigger_id === item.trigger_id &&
      (rule.lifecycle_revision ?? 0) === item.revision && matches(rule, item.dish_id, item.milestone))) return null;
    if (item.milestone === 'before_booking' && item.due_at + item.minutes * 60000 <= now()) return null;
    if (item.milestone === 'no_reply' && db.prepare(`SELECT 1 FROM ai_automation_messages
      WHERE case_id=? AND (state='waiting' OR created_at>?) LIMIT 1`).get(item.case_id, item.sent_at ?? item.due_at - item.minutes * 60000)) return null;
    return item;
  });
  const reminder = (dish:string,id:string):ReminderTiming|undefined=>{
    const config=source?.(dish);
    const minutes=config?.alerts.find(a=>a.on==='no_reply')?.minutes;
    if (!minutes) return;
    const row=db.prepare(`SELECT s.id,s.due_at,s.minutes,s.sent_at FROM ai_automation_case_steps s JOIN ai_automation_cases c USING(case_id,dish_id)
      WHERE c.dish_id=? AND c.case_id=? AND c.state='open' AND NOT c.handed_over AND s.due_at>?
        AND s.milestone='no_reply' AND s.trigger_id=''`).get(dish,id,now()) as DueCaseStep|undefined;
    if (!row || (row.sent_at == null && row.minutes!==minutes)) return;
    const sent_at=row.sent_at ?? row.due_at-row.minutes*60000;
    if (db.prepare("SELECT 1 FROM ai_automation_messages WHERE case_id=? AND (state='waiting' OR created_at>?) LIMIT 1").get(id,sent_at)) return;
    return {id:row.id,due_at:row.due_at,sent_at,minutes:(row.due_at-sent_at)/60000};
  };
  const change=db.transaction((r:ChangeReminderRequest):ReminderTiming=>{
    const item=reminder(r.automation_id,r.case_id);
    const due_at=(item?.sent_at??0)+r.minutes*60000;
    if (!item || item.id!==r.id || item.due_at!==r.due_at || due_at<=now() || due_at===item.due_at ||
        ![1440,2880].includes(r.minutes)) throw new RpcError('conflict','The reminder changed or this time passed. Check this case again.',409);
    db.prepare('UPDATE ai_automation_case_steps SET due_at=?,sent_at=? WHERE id=? AND trigger_id=\'\'')
      .run(due_at,item.sent_at,item.id);
    return {...item,due_at,minutes:r.minutes};
  });
  return {
    record, reminder, assertReviewed, retireObsolete, changeReminder: (r:ChangeReminderRequest)=>change.immediate(r),
    hasFollowUpLinks:(dish:string)=>source?.(dish)?.links.some(link=>matches(link,dish,'no_reply')),
    next(): number | undefined {
      const row = db.prepare('SELECT due_at FROM ai_automation_case_steps ORDER BY due_at LIMIT 1').get() as { due_at: number } | undefined;
      return row?.due_at;
    },
    /** Claim once before handing to the normal notification or event dispatcher. Re-read the exact
     * subscription and timer. A new, paused or edited rule cannot inherit past work. */
    take: (): DueCaseStep | null | undefined => take(),
  };
};
