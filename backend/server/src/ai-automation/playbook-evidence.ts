/** Settings and case evidence are local to this server. Never backdate a version for an upgraded dish.
 * Snapshots use the vault. Event rows carry only closed-set states, dates and local identifiers. */
import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { bookingHourAllowed, RpcError, type RuleImpact, type Dish, type DishAiAutomation } from '@recued/contracts';
import type { createCaseSteps } from './case-steps.js';
import { outcomeReport } from './outcome-report.js';
import { playbookVersions } from './playbook-versions.js';
import type { PreapprovalCodec } from '../storage/preapproval-codec.js';

const digestOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value,(_key,v) =>
  v && typeof v==='object' && !Array.isArray(v) ?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)).digest('hex');
type Observation = {id:string; digest:string; at:number; setup:number; snapshot:string|null};
type CaseTimers = Pick<ReturnType<typeof createCaseSteps>, 'assertReviewed'|'retireObsolete'>;
const scopes = new WeakMap<Database.Database, {
  record: (id:string,settings?:DishAiAutomation)=>void;
  timers: CaseTimers;
}>();
export const checkReviewedTimers = (db:Database.Database,id:string,before?:DishAiAutomation,after?:DishAiAutomation) =>
  scopes.get(db)?.timers.assertReviewed(id,before?.case_alerts??[],after?.case_alerts??[]);
export const recordDishSettings = (db:Database.Database,id:string,settings?:DishAiAutomation) =>
  scopes.get(db)?.record(id,settings);

export function createPlaybookEvidence(db:Database.Database,codec:PreapprovalCodec,now:()=>number,timers:CaseTimers) {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_playbook_versions(
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, dish_id TEXT NOT NULL, digest TEXT NOT NULL,
    at INTEGER NOT NULL, setup INTEGER NOT NULL, snapshot TEXT
  );
  CREATE INDEX IF NOT EXISTS ai_playbook_versions_dish ON ai_playbook_versions(dish_id,seq);
  CREATE TABLE IF NOT EXISTS ai_playbook_events(
    seq INTEGER PRIMARY KEY, case_id TEXT NOT NULL REFERENCES ai_automation_cases(case_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL, version TEXT, at INTEGER NOT NULL, kind TEXT NOT NULL,
    playbook TEXT, status TEXT, booked INTEGER, unconfirmed INTEGER, waiting_since INTEGER, held INTEGER
  );
  CREATE INDEX IF NOT EXISTS ai_playbook_events_case ON ai_playbook_events(case_id,seq);
  CREATE INDEX IF NOT EXISTS ai_playbook_events_dish ON ai_playbook_events(dish_id,at);
  CREATE TABLE IF NOT EXISTS ai_playbook_drafts(
    dish_id TEXT PRIMARY KEY, id TEXT NOT NULL, base TEXT NOT NULL, at INTEGER NOT NULL, snapshot TEXT NOT NULL
  );`);
  const head = (id:string) => db.prepare('SELECT * FROM ai_playbook_versions WHERE dish_id=? ORDER BY seq DESC LIMIT 1')
    .get(id) as Observation|undefined;
  const observe = (id:string,settings:DishAiAutomation,created=false) => {
    const previous = head(id);
    const digest = digestOf(settings);
    if (previous?.digest===digest && previous.snapshot) return previous.id;
    let snapshot:string|null = null;
    try { snapshot=codec.sealSync(settings); }
    catch (err) { if (!(err instanceof RpcError && err.code==='server_locked')) throw err; }
    if (previous?.digest===digest) {
      if (snapshot) db.prepare('UPDATE ai_playbook_versions SET snapshot=? WHERE id=?').run(snapshot,previous.id);
      return previous.id;
    }
    const version=randomUUID();
    db.prepare('INSERT INTO ai_playbook_versions(id,dish_id,digest,at,setup,snapshot) VALUES(?,?,?,?,?,?)')
      .run(version,id,digest,now(),Number(created && !previous),snapshot);
    return version;
  };
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='dishes'").get()) {
    const rows=db.prepare(`SELECT data FROM dishes WHERE json_valid(data) AND json_type(data,'$.ai_automation')='object'`)
      .all() as {data:string}[];
    db.transaction(()=>{
      for (const row of rows) {
        const dish=JSON.parse(row.data) as Dish;
        if (dish.ai_automation) observe(dish.dish_id,dish.ai_automation);
      }
    }).immediate();
  }
  scopes.set(db,{
    timers,
    record(id,settings) {
      if (settings) {
        observe(id,settings,true);
        timers.retireObsolete(id,settings.case_alerts??[]);
        return;
      }
      db.prepare('DELETE FROM ai_playbook_drafts WHERE dish_id=?').run(id);
      db.prepare('DELETE FROM ai_playbook_versions WHERE dish_id=?').run(id);
    },
  });
  // Read the version as part of the very same case write. Old servers can keep writing after a downgrade.
  const version = '(SELECT id FROM ai_playbook_versions WHERE dish_id=NEW.dish_id ORDER BY seq DESC LIMIT 1)';
  const fields = (row:string)=>['playbook','state','booking.start','resolved_unconfirmed','waiting_since'].map(path=>{
    const expr=`CASE WHEN json_valid(${row}.life) THEN json_extract(${row}.life,'$.${path}') END`;
    return path==='booking.start' ? `(${expr} IS NOT NULL)` : expr;
  }).concat(row+'.handed_over');
  const changed=fields('NEW').map((value,i)=>`(${value}) IS NOT (${fields('OLD')[i]})`).join(' OR ');
  for (const [kind,clause] of [['opened','INSERT'],['step','UPDATE OF life,handed_over']] as const) {
    db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS ai_playbook_${kind} AFTER ${clause} ON main.ai_automation_cases
      ${kind==='step'?'WHEN '+changed:''} BEGIN
      INSERT INTO ai_playbook_events(case_id,dish_id,version,at,kind,playbook,status,booked,unconfirmed,waiting_since,held)
      VALUES(NEW.case_id,NEW.dish_id,${version},NEW.updated_at,'${kind}',${fields('NEW').join(',')});
    END;`);
  }
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS ai_playbook_replied AFTER UPDATE OF answered_at ON main.ai_automation_messages
    WHEN OLD.answered_at IS NULL AND NEW.answered_at IS NOT NULL BEGIN
      INSERT INTO ai_playbook_events(case_id,dish_id,version,at,kind) VALUES(NEW.case_id,NEW.dish_id,${version},NEW.answered_at,'replied');
    END;
    CREATE TEMP TRIGGER IF NOT EXISTS ai_playbook_blocked AFTER INSERT ON main.ai_automation_lost_times BEGIN
      INSERT INTO ai_playbook_events(case_id,dish_id,version,at,kind)
        SELECT NEW.case_id,dish_id,(SELECT id FROM ai_playbook_versions v WHERE v.dish_id=c.dish_id ORDER BY seq DESC LIMIT 1),
          NEW.checked,'blocked' FROM ai_automation_cases c WHERE c.case_id=NEW.case_id;
    END;`);
  const recordEvent=(dish:string,id:string,
    kind:'afternoons'|'day'|'two_days'|'take_over'|'hand_back'|'awaiting'|'received'|'closed')=>{
    db.prepare('INSERT INTO ai_playbook_events(case_id,dish_id,version,at,kind) VALUES(?,?,?,?,?)')
      .run(id,dish,head(dish)?.id??null,now(),kind);
  };
  const impacts=(dish:string,since:number,previous?:number)=>{
    type Row={case_id:string;zone:string|null;wanted:number|null;first:number|null;second:number|null;
      sent:number|null; answered:number|null; playbook:string; change:string|null};
    const rows=db.prepare(`SELECT c.case_id,CASE WHEN json_valid(c.life) THEN json_extract(c.life,'$.playbook') END playbook,
      l.zone,l.wanted,l.first,l.second,
      sent.at AS sent,
      (SELECT min(created_at) FROM ai_automation_messages m WHERE m.case_id=c.case_id AND m.created_at>sent.at) answered,
      (SELECT kind FROM ai_playbook_events e WHERE e.case_id=c.case_id AND kind IN ('afternoons','day','two_days')
        AND at>=? ORDER BY seq DESC LIMIT 1) change
      FROM ai_automation_cases c LEFT JOIN ai_playbook_events sent ON sent.seq=(SELECT e.seq FROM ai_playbook_events e
        WHERE e.case_id=c.case_id AND e.kind='replied' AND e.at>=? ORDER BY e.at DESC,e.seq DESC LIMIT 1)
      LEFT JOIN ai_automation_lost_times l ON l.id=(SELECT id FROM ai_automation_lost_times t
        WHERE t.case_id=c.case_id AND t.checked>=? ORDER BY t.checked DESC,t.rowid DESC LIMIT 1)
      WHERE c.dish_id=? AND c.updated_at>=?`).all(since,since,since,dish,since) as Row[];
    const count=(kind:string, list:Row[], evaluate:(r:Row)=>boolean|undefined):RuleImpact=>{
      const result:RuleImpact={affected:0,unchanged:0,unknown:0,examples:[],corrected:false};
      for (const r of list) {
        if (r.change===kind) result.corrected=true;
        const affected=evaluate(r);
        if (affected && result.examples.length<5) result.examples.push(r.case_id);
        result[affected===undefined?'unknown':affected?'affected':'unchanged']++;
      }
      return result;
    };
    const afternoons=count('afternoons',rows.filter(r=>r.playbook==='booking'),r=>{
      if (!r.zone || !r.wanted) return;
      if ([r.wanted,r.first,r.second].some(t=>t && !bookingHourAllowed({afternoons_only:true},t,r.zone!))) return true;
      if (r.first && r.second) return false;
    });
    const timing=(minutes:number)=>count(minutes===1440?'day':'two_days',rows,r=>{
      if (!r.sent || !previous) return;
      if (previous===minutes) return false;
      const due=r.sent+Math.min(previous,minutes)*60000;
      if (r.answered && r.answered>r.sent) return r.answered>due;
      if (due<=now()) return true;
    });
    return {afternoons,reminders:{day:timing(1440),two_days:timing(2880)}};
  };
  const results=(r:import('@recued/contracts').OutcomeRequest)=>{
    codec.assertUnlocked();
    return db.transaction(()=>outcomeReport(db,r,now()))();
  };
  return { results,observe,head,recordEvent,impacts,...playbookVersions(db,codec,now,observe) };
}
