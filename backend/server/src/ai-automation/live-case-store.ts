import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { type AttentionPage, type AttentionRequest, type LiveCase, LIVE_CASE_GROUPS, type LiveCaseGroup, type LiveCasesPage, type LiveCasesRequest, type LiveReview } from '@recued/contracts';

const month = 30 * 86_400_000;
const pageSize = 25;
export interface LostTime {
  id: string; case_id: string; slug: string; record_id: string; source_key: string; wanted: number; checked: number;
  app: string; event_type: string; zone: string;
  first: number | null; second: number | null; automatic: number; kept: number;
}

interface Row {
  dish_id: string; pending_at: number | null; reply_pending: number; lost_at: number | null; invoice_ask: string | null;
  case_id: string; chat_session_id: string | null; updated_at: number;
  repair_review:string|null; contractor_late:number|null;
  playbook: string; status: string; closed: number; handed_over: number;
  booking: number | null; pending: number; scheduled: number; reminder: number | null;
  timer_at: number | null; mail: string | null; answered: number | null; unconfirmed: number | null;
  lost: string | null; last_action: string | null;
}

const resultOf = (row: Row): string | undefined => {
  const { playbook, status } = row;
  if ((playbook === 'booking' || playbook === 'hiring') && row.booking && status !== 'no_show')
    return playbook === 'hiring' ? 'Interview booked' : 'Booking confirmed';
  if (playbook === 'support' && status === 'resolved') return row.unconfirmed ? 'Resolved without confirmation' : 'Resolved';
  if (playbook === 'sales' && status === 'qualified') return 'Lead qualified';
  if (playbook === 'getting_paid' && status === 'paid') return 'Invoice paid';
  if ((playbook === 'order' || playbook === 'store_order') && status === 'delivered') return 'Delivered';
  if (playbook === 'tenant_request' && status === 'done') return 'Repair completed';
  if (playbook === 'comment' && status === 'answered') return 'Comment answered';
  if (playbook === 'errand' && status === 'paid') return 'Bill paid';
  if (playbook === 'errand' && status === 'cancelled') return 'Renewal cancelled';
  if (playbook === 'outreach' && status === 'replied') return 'Reply received';
  return undefined;
};

const position = (row: Row, outcome?: string): [LiveCaseGroup, string] => {
  if (row.pending) return ['attention', 'Waiting for your approval'];
  if (row.closed) return outcome ? ['completed', outcome] : ['closed',
    row.status === 'no_answer' ? 'Closed without a reply' : 'Case closed'];
  if (row.lost) return ['attention', 'Requested time unavailable'];
  if (row.playbook === 'tenant_request') {
    if (row.repair_review === 'cancelled') return ['attention','Visit cancelled. Arrange another visit or confirm completion.'];
    if (row.repair_review === 'completion') return ['attention','Visit date passed. Confirm whether the repair is done.'];
    if (row.status === 'contractor_asked' && (row.contractor_late || !row.timer_at))
      return ['attention','Check the contractor’s availability. The repair is still open.'];
    if (row.status === 'booked' && !row.timer_at) return ['attention','Check this visit and confirm the repair.'];
    if (!row.handed_over && row.status === 'booked') return ['waiting','Visit arranged. Check completion after the visit.'];
    if (!row.handed_over && row.status === 'contractor_asked') return ['waiting','Waiting for a day from the contractor'];
  }
  if (row.handed_over) return ['attention', 'The case is with you'];
  if (row.scheduled) return ['working', 'An action is scheduled or going ahead'];
  if (row.mail === 'waiting') return ['working', 'Email queued for processing'];
  if (row.status === 'with_owner') return ['attention', 'Waiting for your decision'];
  if (row.status === 'says_paid') return ['attention', 'Payment reported, awaiting verification'];
  if (row.last_action === 'failed' && !row.answered) return ['attention', 'The last action failed'];
  if (row.status === 'cancelled') return ['working', 'Cancelled, case still open'];
  if (outcome) return ['completed', outcome];
  if (row.answered || row.status === 'needs_info' || (row.playbook === 'outreach' && row.status === 'waiting'))
    return ['waiting', 'Waiting for a reply'];
  if (row.mail === 'dropped') return ['attention', 'Email processing stopped'];
  if (row.last_action === 'refused') return ['attention', 'The last action was refused'];
  return ['working', 'Case open'];
};

// No mail bodies, variables, provider IDs or tool arguments in the projection. Keep old open cases.
const query = (across = false) => `SELECT c.dish_id, c.case_id, c.updated_at, c.chat_session_id, c.timer_at, c.handed_over,
  (c.state='closed') AS closed,
  CASE WHEN json_valid(c.life) THEN json_extract(c.life,'$.playbook') END AS playbook,
  CASE WHEN json_valid(c.life) THEN json_extract(c.life,'$.state') END AS status,
  CASE WHEN json_valid(c.life) THEN json_extract(c.life,'$.repair_review') END AS repair_review,
  CASE WHEN json_valid(c.life) THEN json_extract(c.life,'$.contractor_late_told') END AS contractor_late,
  CASE WHEN json_valid(c.life) THEN json_extract(c.life,'$.booking.start') END AS booking,
  CASE WHEN json_valid(c.life) THEN json_extract(c.life,'$.resolved_unconfirmed') END AS unconfirmed,
  m.state AS mail, m.answered_at AS answered,
  ${across ? `a.decided_at AS pending_at,
  (SELECT l.checked FROM ai_automation_lost_times l WHERE l.case_id=c.case_id AND l.slug=m.slug
    AND l.record_id=m.record_id AND l.active=1 AND m.answered_at IS NULL) AS lost_at,` : ''}
  CASE WHEN a.tool_name='invoice.remind' THEN a.ask_id END AS invoice_ask,
  (a.tool_name='case.reply' AND c.handed_over=0) AS reply_pending,
  (a.rowid IS NOT NULL) AS pending,
  (SELECT outcome FROM ai_automation_actions a WHERE a.case_id=c.case_id ORDER BY decided_at DESC,a.rowid DESC LIMIT 1) AS last_action,
  EXISTS(SELECT 1 FROM ai_automation_notify_items n WHERE n.case_id=c.case_id AND n.state IN ('waiting','going')) AS scheduled,
  (SELECT min(due_at) FROM ai_automation_case_steps t WHERE t.case_id=c.case_id AND trigger_id='') AS reminder,
  (SELECT id FROM ai_automation_lost_times l WHERE l.case_id=c.case_id AND l.slug=m.slug AND l.record_id=m.record_id
    AND m.answered_at IS NULL AND l.wanted>? AND l.checked>=? AND l.active=1) AS lost
  FROM ai_automation_cases c LEFT JOIN ai_automation_messages m ON m.rowid=(
    SELECT rowid FROM ai_automation_messages WHERE case_id=c.case_id ORDER BY created_at DESC,rowid DESC LIMIT 1)
  LEFT JOIN ai_automation_actions a ON a.rowid=(
    SELECT p.rowid FROM ai_automation_actions p WHERE p.case_id=c.case_id AND p.decision='ask' AND p.outcome IS NULL
    AND NOT EXISTS(SELECT 1 FROM ai_automation_notify_items n WHERE n.case_id=c.case_id
      AND n.hold_run_id=p.hold_run_id AND n.state IN ('waiting','going'))
    ORDER BY p.decided_at,p.rowid LIMIT 1)
  WHERE ${across ? "c.state='open'" : "c.dish_id=? AND (c.state='open' OR c.updated_at>=?) ORDER BY c.updated_at DESC,c.case_id DESC"}`;

export const createLiveCaseStore = (db: Database.Database, now: () => number, changed: (id: string) => void) => {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_automation_lost_times (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    slug TEXT NOT NULL, record_id TEXT NOT NULL, source_key TEXT NOT NULL, wanted INTEGER NOT NULL, checked INTEGER NOT NULL,
    app TEXT NOT NULL, event_type TEXT NOT NULL, zone TEXT NOT NULL, first INTEGER, second INTEGER,
    automatic INTEGER NOT NULL, kept INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    UNIQUE(case_id,slug,record_id)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_lost_checked ON ai_automation_lost_times(checked);
  CREATE TABLE IF NOT EXISTS ai_automation_skips (
    dish_id TEXT NOT NULL, ref TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(dish_id,ref)
  );
  CREATE INDEX IF NOT EXISTS ai_automation_skips_at ON ai_automation_skips(at);`);
  const scan = db.prepare(query());
  const newest = db.prepare(`SELECT rowid,slug,record_id,answered_at FROM ai_automation_messages
    WHERE case_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1`);
  const message = (id: string) => newest.get(id) as
    { rowid: number; slug: string; record_id: string; answered_at: number | null } | undefined;
  const sourceKey = (slug: string, id: string, incarnation?: string) =>
    createHash('sha256').update(JSON.stringify([slug,id,incarnation])).digest('hex');
  const recent = (since: number) => {
    db.prepare('DELETE FROM ai_automation_skips WHERE at<?').run(since);
    db.prepare('DELETE FROM ai_automation_lost_times WHERE checked<?').run(since);
  };
  recent(now()-month);
  const conflict = (caseId: string, id: string) => db.prepare(`SELECT * FROM ai_automation_lost_times
    WHERE case_id=? AND id=? AND active=1 AND wanted>? AND checked>=?`)
    .get(caseId,id,now(),now()-month) as LostTime | undefined;
  const review = (dish: string, since: number) => {
    const result: LiveReview['conflicts'] = { eligible:0, insufficient:0, unknown:0, manual:0, examples:[] };
    // A booking with no saved availability evidence cannot be classified in hindsight.
    const missing = db.prepare(`SELECT count(*) AS n FROM ai_automation_cases c WHERE dish_id=? AND updated_at>=?
      AND json_valid(c.life) AND json_extract(c.life,'$.playbook')='booking'
      AND NOT EXISTS(SELECT 1 FROM ai_automation_lost_times l WHERE l.case_id=c.case_id AND l.checked>=?)`)
      .get(dish,since,since) as { n:number };
    result.unknown = missing.n;
    const rows = db.prepare(`SELECT l.case_id,l.first,l.second,l.kept,l.automatic FROM ai_automation_lost_times l
      JOIN ai_automation_cases c ON c.case_id=l.case_id WHERE c.dish_id=? AND l.checked>=? ORDER BY l.checked DESC`);
    for (const row of rows.iterate(dish, since) as Iterable<Pick<LostTime,'case_id'|'first'|'second'|'kept'|'automatic'>>) {
      if (row.kept && !row.automatic) result.manual++;
      if (!row.first || !row.second) result.insufficient++;
      else {
        result.eligible++;
        if (result.examples.length < 5 && !result.examples.includes(row.case_id)) result.examples.push(row.case_id);
      }
    }
    return result;
  };
  // Reuse the live view's classification. Page after grouping so two holds (or a hold
  // and a booking conflict) for one case cannot produce two cards.
  const across = db.prepare(query(true));
  const attention = (request: AttentionRequest, name: (dish: string) => string | undefined,
    title: (session: string | null) => string | undefined,
    describe: (loss: LostTime, dish: string) => LiveCase['conflict']): AttentionPage => {
    const at = now();
    const rows: Array<{ row: Row; since: number; reason: string }> = [];
    let total = 0;
    for (const row of across.iterate(at, at-month) as Iterable<Row>) {
      const [group, reason] = position(row, resultOf(row));
      if (group !== 'attention') continue;
      total++;
      const since = row.pending_at ?? (row.lost ? row.lost_at : null) ?? row.updated_at;
      const after = request.cursor;
      if (after && (since < after.since || (since === after.since && row.case_id <= after.case_id))) continue;
      rows.push({ row, since, reason });
    }
    rows.sort((a,b) => a.since - b.since || (a.row.case_id < b.row.case_id ? -1 : a.row.case_id > b.row.case_id ? 1 : 0));
    const cases = rows.slice(0, pageSize).map(({row, since, reason}) => {
      const next = Math.min(row.reminder ?? Infinity, row.timer_at ?? Infinity);
      const chatName = title(row.chat_session_id);
      const loss = row.lost && conflict(row.case_id, row.lost);
      return {
        case_id: row.case_id, automation_id: row.dish_id, automation_name: name(row.dish_id) || 'Automation',
        since, reason, pending: !!row.pending, updated_at: row.updated_at, playbook: row.playbook || 'support',
        ...(row.chat_session_id && { chat_session_id: row.chat_session_id }),
        ...(row.reply_pending && { reply_pending: true as const }),
        ...(row.invoice_ask && { reminder_ask_id: row.invoice_ask }),
        ...(Number.isFinite(next) && { next_at: next }), ...(chatName && { name: chatName }),
        ...(loss && { conflict: describe(loss, row.dish_id) }),
      };
    });
    const last = cases.at(-1);
    return { cases, total, ...(last && rows.length > pageSize &&
      { next_cursor: { since: last.since, case_id: last.case_id } }) };
  };
  return {
    message, conflict, review, sourceKey, attention,
    page(request: LiveCasesRequest, title: (session: string | null) => string | undefined,
      describe: (loss: LostTime) => LiveCasesPage['cases'][number]['conflict']): LiveCasesPage {
      const at = now();
      const since = at - month;
      const counts: LiveCasesPage['counts'] = { attention:0, waiting:0, working:0, completed:0, closed:0 };
      const lists: Record<LiveCaseGroup, Row[]> = { attention:[], waiting:[], working:[], completed:[], closed:[] };
      const outcomes = new Map<string, number>();
      const before = request.cursor;
      for (const row of scan.iterate(at,since,request.automation_id,since) as Iterable<Row>) {
        const outcome = resultOf(row);
        const [group] = position(row, outcome);
        counts[group]++;
        if (outcome) outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
        if (before && (row.updated_at > before.updated_at ||
          (row.updated_at === before.updated_at && row.case_id >= before.case_id))) continue;
        if (lists[group].length <= pageSize) lists[group].push(row);
      }
      const group = request.group ?? (Object.keys(LIVE_CASE_GROUPS) as LiveCaseGroup[]).find(g => counts[g]) ?? 'attention';
      const cases = lists[group].slice(0,pageSize).map(row => {
        const outcome = resultOf(row);
        const loss = row.lost && conflict(row.case_id,row.lost);
        const name = title(row.chat_session_id);
        const next = Math.min(row.reminder ?? Infinity, row.timer_at ?? Infinity);
        return { case_id:row.case_id, updated_at:row.updated_at, reason:position(row,outcome)[1],
          review:{pending:!!row.pending,...(row.reply_pending && {reply_pending:true as const}),...(row.invoice_ask && {reminder_ask_id:row.invoice_ask})},
          ...(name && { name }), ...(outcome && { outcome }), ...(Number.isFinite(next) && { next_at:next }),
          ...(loss && { conflict:describe(loss) }) };
      });
      const last = cases.at(-1);
      return { automation_id:request.automation_id, group, cases, counts, since,
        outcomes: Array.from(outcomes, ([name,count]) => ({ name, count })),
        ...(last && lists[group].length > pageSize && { next_cursor:{ case_id:last.case_id, updated_at:last.updated_at } }) };
    },
    recordLoss(input: { case_id:string; slug:string; record_id:string; source_key:string; wanted:number; app:string; event_type:string;
      zone:string; alternatives:number[]; automatic:boolean }) {
      const at = now();
      recent(at-month);
      const [first,second] = input.alternatives;
      const saved = db.prepare(`INSERT INTO ai_automation_lost_times
        (id,case_id,slug,record_id,source_key,wanted,checked,app,event_type,zone,first,second,automatic) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(case_id,slug,record_id) DO UPDATE SET id=excluded.id, source_key=excluded.source_key,
        wanted=excluded.wanted, checked=excluded.checked,
        app=excluded.app,event_type=excluded.event_type,zone=excluded.zone,first=excluded.first,second=excluded.second,
        automatic=excluded.automatic WHERE kept=0 AND active=1`)
        .run(randomUUID(),input.case_id,input.slug,input.record_id,input.source_key,input.wanted,at,input.app,input.event_type,input.zone,
          first ?? null,second ?? null,input.automatic ? 1 : 0);
      if (saved.changes) changed(input.case_id);
    },
    retire(id: string) {
      db.prepare('UPDATE ai_automation_lost_times SET active=0 WHERE case_id=? AND active=1').run(id);
    },
    kept(id:string, caseId:string) {
      db.prepare('UPDATE ai_automation_lost_times SET kept=1 WHERE id=? AND case_id=?').run(id,caseId);
      changed(caseId);
    },
    skip(dish:string, slug:string, record:string, incarnation:string | undefined, reason:string) {
      const at = now();
      recent(at-month);
      db.prepare('INSERT OR REPLACE INTO ai_automation_skips(dish_id,ref,reason,at) VALUES (?,?,?,?)')
        .run(dish,sourceKey(slug,record,incarnation),reason,at);
    },
    skipped(dish:string, slug:string, record:string, incarnation?:string) {
      const row = db.prepare('SELECT reason FROM ai_automation_skips WHERE dish_id=? AND ref=? AND at>=?')
        .get(dish,sourceKey(slug,record,incarnation),now()-month) as { reason:string } | undefined;
      return row?.reason;
    },
    forget(dish:string) {
      db.prepare('DELETE FROM ai_automation_skips WHERE dish_id=?').run(dish);
      db.prepare(`DELETE FROM ai_automation_lost_times WHERE case_id IN
        (SELECT case_id FROM ai_automation_cases WHERE dish_id=?)`).run(dish);
    },
  };
};
