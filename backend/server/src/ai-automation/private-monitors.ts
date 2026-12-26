import { randomUUID, createHmac } from 'node:crypto';
import type Database from 'better-sqlite3';
import { runDueChecks } from './run-due-checks.js';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, MAIL_FOLLOW_UP_LABELS, calendarMeetingEntryHref, canonicalJSONStringify, type AutomationMonitor,
  type MonitorSelection, type MonitorNotice, type MonitorStatus, type MonitorCommand, type AutomationStart,
  aiAutomationInvoiceClientOf, type AutomationRehearsalResult,
} from '@recued/contracts';
import { rehearsal, type Sample, type ShowSample } from './chat-rehearsal.js';
import type { MailFollowUpService } from '../mail-follow-up-service.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import { encryptSync, decryptSync } from '../storage/secret-text.js';
import { createProjectMonitor, describe, type ProjectSnapshot } from './project-monitor.js';
import { readProtection, overlapsPrivateTime, type ProtectedTime } from './protected-time.js';
import { readInvoiceSelection, type InvoiceMonitor, type InvoiceSnapshot } from './invoice-monitor.js';
import { invoiceSummary } from './verified-invoices.js';
import { meetingCandidates, type MeetingReader } from './meeting-monitor.js';
import { fields, nextCheck, pastReportEnd, readRef, readTiming, reference } from './resolve-request.js';

const minute = 60_000;
const day = 1440 * minute;
const fail = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const changed = () => fail('The source, choice or timing changed. Review the current details.');
const unavailable = () => fail('I can’t verify this source with the current permissions. Check access and try again.');
const label = (at: number, zone: string) => new Intl.DateTimeFormat('en-US', {
  timeZone: zone, dateStyle:'medium', timeStyle:'short',
}).format(at);

// A clock time and a region alone can name two instants on the same day.
const meetingWindow = (slug:string, event:ReturnType<MeetingReader>, timeZone:string) => {
  const clock=new Intl.DateTimeFormat('en-US',{timeZone,month:'short',day:'numeric',year:'numeric',
    hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  return slug+' · '+clock.format(event.start)+' to '+clock.format(event.end);
};

export interface MonitorDeps {
  db: Database.Database;
  workspace: string;
  key: () => Uint8Array | null;
  now: () => number;
  zone: () => string;
  work: WorkEntityStore;
  meeting?: MeetingReader;
  replies?: { allowed: () => boolean; read: MailFollowUpService['reportWatch'] };
  invoices?: InvoiceMonitor;
  protection?: ProtectedTime;
  allowed: (kind: MonitorSelection['kind']) => boolean;
  activate: () => boolean;
  preview?: () => boolean;
  origin: (id: string, selection?:MonitorSelection) => AutomationStart;
  changeMeeting?: (start:AutomationStart, selection:Extract<MonitorSelection,{kind:'meeting'}>, title:string) => void;
}

type State = {
  view: AutomationMonitor;
  selection: MonitorSelection;
  binding: string;
  origin?: string;
  project?: ProjectSnapshot;
  invoices?: InvoiceSnapshot;
  fromList?: true;
  receipt?: number;
  occurrence?: string;
  meetingStart?: number;
  watchIdentity?: string;
};
interface Row { id:string; revision:number; payload:string }
const selectionOf = (raw: unknown): MonitorSelection => {
  if (raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'protection') return readProtection(raw);
  if (raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'invoices') return readInvoiceSelection(raw);
  const { kind } = fields(raw, ['kind','event','minutes','project_id','backlog','timing','watches']);
  if (kind === 'meeting') {
    const { event, minutes } = fields(raw,['kind','event','minutes']);
    const { slug, record_id } = fields(event,['slug','record_id']);
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440)
      return fail('Choose a delay of up to one day.');
    return { kind, event:{ slug:reference(slug), record_id:reference(record_id) }, minutes };
  }
  if (kind === 'project') {
    const { project_id, backlog } = fields(raw,['kind','project_id','backlog']);
    if (backlog !== 'include' && backlog !== 'exclude') return fail('Choose how to handle the current backlog.');
    return { kind, project_id:reference(project_id), backlog };
  }
  if (kind === 'commitments') {
    const { timing,watches } = fields(raw,['kind','timing','watches']);
    if (watches === undefined) return {kind,timing:readTiming(timing)};
    if (!Array.isArray(watches) || !watches.length || watches.length > 10)
      return fail('Choose up to ten reply watches.');
    const selected = watches.map(readRef).sort((a,b)=>a.id.localeCompare(b.id));
    if (new Set(selected.map(r=>r.id)).size !== selected.length) return fail('Choose each watch once.');
    return {kind,timing:readTiming(timing),watches:selected};
  }
  return unavailable();
};

export const createPrivateMonitors = (deps: MonitorDeps) => {
  const { db, workspace, now, zone } = deps;
  const projects = createProjectMonitor(db,deps.work);
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_monitors (
      workspace TEXT NOT NULL, id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL,
      pattern TEXT NOT NULL, next_check INTEGER, changed_at INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS automation_monitor_exact ON automation_monitors(workspace,pattern)
      WHERE state IN ('review','active','paused','held');
    CREATE INDEX IF NOT EXISTS automation_monitor_due ON automation_monitors(workspace,state,next_check);
  `);
  const key = () => deps.key() ?? unavailable();
  const hash = (value:unknown) => createHmac('sha256',key()).update(canonicalJSONStringify([workspace,value])).digest('hex');
  const aad = (id:string, rev:number) => JSON.stringify(['monitor-v3',workspace,id,rev]);
  const open = (row: Row): State => JSON.parse(decryptSync(row.payload,key(),aad(row.id,row.revision))) as State;
  const read = (id:string) => {
    const row = db.prepare('SELECT * FROM automation_monitors WHERE workspace=? AND id=?').get(workspace,id) as Row | undefined;
    return row ? open(row) : changed();
  };
  const protectedBlock = ({view:v,selection:s,occurrence}:State) => {
    if (s.kind !== 'protection' || v.state !== 'active' || !deps.activate() || !deps.allowed('protection')
      || v.time_zone !== zone()) return unavailable();
    const live = (deps.protection ?? unavailable()).lookup(s,zone(),now());
    return occurrence === live.stamp ? live.b : changed();
  };
  deps.protection?.checkWith((id,desk,at)=>{
    const state = read(id);
    const s = state.selection;
    if (s.kind !== 'protection' || s.desk !== desk) return false;
    return !overlapsPrivateTime(s,protectedBlock(state),at,zone());
  });
  const token = (s:MonitorSelection) => hash(s.kind === 'meeting' ? [s.kind,s.event]
    : s.kind === 'project' ? [s.kind,s.project_id]
    : s.kind === 'commitments' && s.watches ? [s.kind,s.timing,s.watches.map(r=>r.id),zone()] : [s,zone()]);
  const save = (state:State, at:number, poll?:number) => {
    const v = state.view;
    v.revision++;
    const next = v.state === 'active' ? poll ?? v.next_at ?? unavailable() : null;
    db.prepare(`INSERT INTO automation_monitors VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      pattern=CASE WHEN automation_monitors.state='review' AND excluded.state='review'
        THEN excluded.pattern ELSE automation_monitors.pattern END,
      revision=excluded.revision,state=excluded.state,next_check=excluded.next_check,
      changed_at=excluded.changed_at,payload=excluded.payload`).run(workspace,v.id,v.revision,v.state,token(state.selection),
        next,at,encryptSync(JSON.stringify(state),key(),aad(v.id,v.revision)));
    return v;
  };
  const notice = (v:AutomationMonitor, at:number, headline:string, items:string[], issue=false, link?:string) => {
    const result:MonitorNotice = {id:randomUUID(),at,headline,items,...(issue && {issue:true}),...(link && {link})};
    v.notices.unshift(result);
    if (v.notices.length > 30) {
      const older = v.notices.splice(30);
      if (older.some(n => !n.seen)) {
        result.issue = true;
        result.items.push('More than 30 reports. Older results have expired. Review the source for the full list.');
      }
    }
  };
  const commitments = () => {
    const id = RECUED_BUILTIN_SOURCE_ID('commitment');
    if (deps.work.getSource(id)?.source_kind !== 'builtin') return unavailable();
    const all = deps.work.listCommitments({ source_id:id,limit:501 });
    if (all.length > 500 || all.some(c => c.connection_id || c.pending_write || c.sync_state !== 'live'))
      return fail('A complete local commitments report is unavailable.');
    return all.filter(c => c.lifecycle_state === 'pending');
  };
  const watched = (s:Extract<MonitorSelection,{kind:'commitments'}>, expected?:string) => {
    if (!s.watches) return [];
    if (!deps.replies?.allowed()) return unavailable();
    const watches = s.watches.map(ref => {
      const watch = deps.replies!.read(ref.id) ?? unavailable();
      if (!expected && watch.revision !== ref.revision) return changed();
      return watch;
    });
    if (new Set(watches.map(w=>w.mailbox)).size !== 1) return fail('Choose watches from one mailbox.');
    if (expected && hash(watches.map(w=>w.identity)) !== expected) return changed();
    return watches;
  };
  const commitmentItems = (rows:ReturnType<typeof commitments>, watches:ReturnType<typeof watched>, timeZone:string) => {
    const labels = { outbound:'I promised', inbound:'Waiting on someone', internal:'Private' };
    const items = rows.length ? rows.map(c => labels[c.direction] + ' · ' + c.statement)
      : ['No pending local commitments.'];
    for (const watch of watches) {
      const checked = watch.checked_at ? 'Last checked ' + label(watch.checked_at,timeZone) : 'Not checked yet';
      items.push('Reply watch · ' + watch.label + ' · ' + MAIL_FOLLOW_UP_LABELS[watch.state] + ' · ' + checked);
    }
    return items;
  };
  const inspect = (s:MonitorSelection, at:number, id:string, previous?:string, show?:ShowSample, fromList=false): State => {
    if (!deps.allowed(s.kind)) return unavailable();
    const view:AutomationMonitor = { id, kind:s.kind, revision:0, state:'review', time_zone:zone(),
      title:'', steps:[], expires_at:at+day, notices:[] };
    if (s.kind === 'protection') {
      const {stamp,proof} = (deps.protection ?? unavailable()).review(s,view,at,show);
      return {view,selection:s,occurrence:stamp,binding:hash(proof)};
    }
    if (s.kind === 'meeting') {
      const event = deps.meeting?.(s.event,at);
      if (!event || event.cancelled) return fail('Choose a confirmed meeting.');
      if (!event.note) return fail('Add notes for this occurrence and select the meeting again.');
      view.next_at = event.end + s.minutes * minute;
      if (view.next_at <= at) return fail('Choose a future follow-up time.');
      view.title = event.title;
      view.steps = [
        meetingWindow(s.event.slug,event,zone()),
        'Check once, ' + s.minutes + (s.minutes===1?' minute':' minutes') + ' after the meeting ends. Follow a moved meeting and skip a cancellation.',
        'Read only this meeting’s entry in “' + event.note.title + '”. Show unchecked items as possible commitments in Today.',
        'Review who promised what. No task, invitation or message will be created.',
      ];
      if (show) {
        const items=meetingCandidates(event.note.body);
        show({heading:items.length ? 'Possible commitments' : 'No open checklist items',
          items, detail:'From the selected meeting’s notes today. Notes can change before the check. No task was created.'});
      }
      return { view, selection:s, occurrence:event.identity, meetingStart:event.start, binding:hash([event.identity,event.note.key]) };
    }
    if (s.kind === 'project') {
      const {snapshot,title,rows} = projects.read(s.project_id,at,zone());
      const count = snapshot.members.filter(m => m.past).length;
      view.title = title + ' · New overdue tasks';
      const localTasks = rows.length === 1 ? '1 local task' : rows.length + ' local tasks';
      view.steps = ['Check ' + localTasks + ' and new tasks added to this project. Excludes subprojects and other accounts.',
        (s.backlog === 'include' ? 'Include ' : 'Leave out ') + count + ' already overdue at activation.',
        'Check every minute. A date without a time ends at local midnight. Post changes privately in Today.',
        'Pausing leaves current tasks and past results alone. Resuming starts with a new baseline.'];
      view.next_at = at + minute;
      if (show) {
        const past=new Set(snapshot.members.filter(m=>m.past).map(m=>m.id));
        show({heading:s.backlog==='include' && past.size ? 'Already overdue' : 'No initial notice',
          items:s.backlog==='include' ? describe(rows,snapshot,past) : [],
          detail:(s.backlog==='exclude' ? past.size+' already overdue left out. ' : '')+
            'Future updates cover new overdue tasks in '+title+' only.'});
      }
      return { view, selection:s, project:snapshot, binding:hash([snapshot.created,snapshot.members,title]) };
    }
    if (s.kind === 'invoices') {
      const {snapshot,proof} = (deps.invoices ?? unavailable()).inspect(s,view,at,show,fromList);
      return { view,selection:s,invoices:snapshot,binding:hash(proof),...(fromList && {fromList:true}) };
    }
    const active = commitments();
    const watches = watched(s,previous);
    view.title = 'My open commitments';
    view.next_at = nextCheck(s.timing,zone(),at) ?? changed();
    const timing = s.timing;
    view.steps = ['Read my local Recued commitments each time. Currently ' + active.length + ' pending.',
      'Separate promises I made, things I’m waiting on and private commitments.',
      ...(watches.length ? ['Include only these saved reply watches. Report their last known status without checking mail for replies, drafting or sending.',
        ...watches.map(w=>w.label)] : ['No reply watches.']),
      (timing.kind === 'daily' ? 'Every day' : timing.kind === 'once' ? 'Once on ' + timing.date :
        'Every ' + ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][timing.weekday-1]) + ' at ' + timing.time
      + (timing.kind !== 'once' && timing.through ? ' through ' + timing.through : '') + '. Only in Today.'];
    show?.({heading:'Open commitments',items:commitmentItems(active,watches,view.time_zone),
      detail:'Based on the current local list.'+(watches.length?' Reply watches show saved status only. No mail was checked.':'')});
    const items = active.map(c => [c.id,c.created_at,c.updated_at]);
    return {view,selection:s,binding:hash(watches.length ? [items,watches.map(w=>[w.identity,w.revision])] : items),
      ...(watches.length && {watchIdentity:hash(watches.map(w=>w.identity))})};
  };
  // Share the actual activation checks. The sample stays local until the
  // complete review (including its next occurrence) has been verified.
  const recheck = (state:State, at:number, first:boolean, show?:ShowSample) => {
    const {view:v,selection:s}=state;
    const live=inspect(s,at,v.id,first ? undefined : state.watchIdentity,show,state.fromList);
    if (s.kind==='protection' && live.occurrence!==state.occurrence) return changed();
    if (first && s.kind==='meeting') {
      // Earlier pending reviews stored only the displayed time. Refresh
      // once to verify the instant. Running checks still follow moves.
      if (state.meetingStart===undefined) return fail('Refresh this review to confirm the exact meeting time.');
      if (live.view.title!==v.title || live.meetingStart!==state.meetingStart) return changed();
    }
    const fixedTime=s.kind!=='project' && s.kind!=='protection' && !(s.kind==='invoices' && s.action==='reminders');
    if ((first || s.kind==='meeting') && (live.binding!==state.binding ||
        (fixedTime && v.next_at!==undefined && live.view.next_at!==v.next_at))) return changed();
    return live;
  };
  const requirePending = (state:State, revision:number, at:number) => {
    const v=state.view;
    if (deps.preview?.()===false) return unavailable();
    if (v.state!=='review' || v.revision!==revision || (v.expires_at ?? 0)<=at || zone()!==v.time_zone)
      return changed();
    if (state.origin) deps.origin(state.origin);
    if (!mayShow(state)) return unavailable();
  };
  const rehearse = db.transaction((raw:unknown) => {
    const ref=readRef(raw), state=read(ref.id), at=now();
    requirePending(state,ref.revision,at);
    let sample:Sample|undefined;
    recheck(state,at,true,value=>{sample=value;});
    return rehearsal(sample ?? unavailable(),at,state.view.time_zone);
  }).deferred;
  // A preview has no durable side effects. A signed row can open only
  // the exact individual review that produced it, never approve a send.
  const previewProof=(state:State,at:number,start?:string)=>hash([
    'overdue-reminder',start ?? null,at,state.view.time_zone,state.selection,state.binding,
  ]);
  const previewOverdue=db.transaction((raw:unknown):AutomationRehearsalResult=>{
    const input=fields(raw,['time_zone','desk','from','start_id']);
    const desk=reference(input.desk), from=reference(input.from), at=now(), time_zone=zone();
    const start=input.start_id===undefined ? undefined : deps.origin(reference(input.start_id));
    if (time_zone!==input.time_zone || (start && !start.monitor?.overdue_once)) return changed();
    const source=deps.invoices;
    if (!source || deps.preview?.()===false || !deps.allowed('invoices') || !source.claims.canSendOnce()
      || !source.claims.senders().some(s=>s.desk===desk && s.from===from)) return unavailable();
    const rows=source.overdueRows(at,time_zone);
    const payments:NonNullable<AutomationRehearsalResult['payments']>={ready:[],excluded:[]};
    const numbers=new Set<string>(), addresses=new Set<string>(), repeated=new Set<string>();
    for (const {facts} of rows) {
      if (numbers.has(facts.ref)) return fail('Invoice numbers must be unique. Check Invoice Book first.');
      numbers.add(facts.ref);
      const address=aiAutomationInvoiceClientOf(facts);
      if (address && addresses.has(address)) repeated.add(address);
      if (address) addresses.add(address);
    }
    for (const row of rows) {
      const ref=row.facts.ref;
      if (repeated.has(aiAutomationInvoiceClientOf(row.facts) ?? '')) {
        payments.excluded.push({ref,reason:'Several overdue invoices share this address. Review one invoice at a time.'});
        continue;
      }
      try {
        const state=inspect({kind:'invoices',action:'remind_once',desk,from,ref:reference(ref)},at,randomUUID(),undefined,undefined,true);
        const mail=state.invoices?.mail, member=state.invoices?.rows[0];
        if (!mail || member?.id!==row.id || member.identity!==row.identity || member.key!==row.facts.invoice_key ||
            member.ref!==ref || state.view.steps[1]!==invoiceSummary(row,true)) return changed();
        payments.ready.push({ref,summary:invoiceSummary(row,true),from:mail.address,to:mail.to,
          subject:mail.subject,body:mail.body,proof:previewProof(state,at,start?.id)});
      } catch (error) {
        if (!(error instanceof RpcError) || error.code!=='resource_changed') throw error;
        payments.excluded.push({ref,reason:error.message});
      }
    }
    return {checked_at:at,time_zone,heading:rows.length===1?'1 overdue invoice':rows.length+' overdue invoices',items:[],
      detail:'Only invoices overdue at this check. Review each email separately. Nothing has been sent or scheduled.',payments};
  }).deferred;
  const clean = (at:number) => {
    db.prepare(`DELETE FROM automation_monitors WHERE workspace=? AND state='review' AND changed_at<=?`)
      .run(workspace,at-day);
  };
  const usingPattern = (pattern:string) => db.prepare(`SELECT * FROM automation_monitors WHERE workspace=? AND pattern=?
    AND state IN ('review','active','held','paused')`).get(workspace,pattern) as Row | undefined;
  const command = db.transaction((input: MonitorCommand): AutomationMonitor => {
    const raw = fields(input,['action','id','revision','selection','time_zone','start_id','start_revision','replaces','preview']);
    const at = now(), action = raw.action;
    const changing=action==='change_meeting';
    if (action === 'review' || changing) {
      const { selection, time_zone, start_id, start_revision, replaces, preview } =
        fields(input,['action','selection','time_zone','start_id','start_revision','replaces',...(changing?[]:['preview'])]);
      if (time_zone !== zone()) return changed();
      const s = selectionOf(selection);
      const start = start_id === undefined ? undefined : deps.origin(reference(start_id),s);
      if (start?.monitor?.overdue_once && preview===undefined) return changed();
      if (preview!==undefined && (replaces!==undefined || (start && !start.monitor?.overdue_once) ||
          s.kind!=='invoices' || s.action!=='remind_once')) return changed();
      if (start?.monitor?.one_reminder && (s.kind!=='invoices' || s.action!=='remind_once')) return changed();
      const coverage=start?.monitor?.reminders;
      const limit=start?.monitor?.invoice_limit;
      if (limit?.kind==='daily_until' && (s.kind!=='invoices' || s.action!=='watch' || s.refs.length!==1 ||
        limit.time!==undefined && s.timing.time!==limit.time ||
        s.timing.kind!=='daily' || s.timing.through!==limit.through || s.timing.skip_dates || s.alert_after_days!==undefined))
        return changed();
      if (limit?.kind==='unpaid' && (s.kind!=='invoices' || s.action!=='watch' || s.refs.length!==1 ||
        s.timing.kind!=='daily' || s.timing.time!==start?.timing?.time || s.timing.through ||
        s.timing.skip_dates || s.alert_after_days!==limit.alert_after_days))
        return changed();
      if (limit?.kind==='new_overdue' && (s.kind!=='invoices' || s.action!=='reminders' || !s.future ||
        s.refs.length!==0 || s.through!==limit.through)) return changed();
      if (coverage && (s.kind!=='invoices' || s.action!=='reminders' ||
        s.future!==(coverage.include!=='fixed') || (coverage.include==='future' ? s.refs.length!==0
          : !s.refs.length || (coverage.count!==undefined && s.refs.length!==coverage.count)))) return changed();
      if (s.kind === 'protection' && !start) return fail('Select the calendar block in Chat first.');
      if (start && start.monitor?.kind!==s.kind) return changed();
      if (!changing) {
        if (start && (s.kind==='meeting' || s.kind==='protection') && hash(s.event)!==hash(start.monitor?.event)) return changed();
        if (start_revision!==(s.kind==='meeting' ? start?.revision : undefined)) return changed();
      }
      const edit = replaces===undefined ? undefined : readRef(replaces);
      const prior = edit ? read(edit.id) : undefined;
      if (prior && (prior.fromList || !start || prior.origin!==start.id || prior.view.revision!==edit?.revision ||
        prior.view.state!=='review' || (prior.view.expires_at??0)<=at || !mayShow(prior))) return changed();
      if (prior && !!prior.view.one_reminder!==(s.kind==='invoices' && s.action==='remind_once')) return changed();
      clean(at);
      let replaceMeeting:((title:string)=>void)|undefined;
      if (changing) {
        const replace=deps.changeMeeting;
        if (!replace || start?.kind!=='request' || s.kind!=='meeting' || !start.monitor?.event ||
            start_revision!==(start.revision ?? 1) || hash(s.event)===hash(start.monitor.event)) return changed();
        // A different tab may have opened or started the original review.
        // Only an explicit edit of its exact pending revision may replace it.
        const original=usingPattern(token({...s,event:start.monitor.event}));
        if (original && original.id!==prior?.view.id) {
          const {view}=open(original);
          if (view.session_id===start.session_id && view.message_id===start.message_id) return changed();
        }
        replaceMeeting=title=>replace(start,s,title);
      }
      const proposal = inspect(s,at,prior?.view.id ?? randomUUID(),undefined,undefined,preview!==undefined);
      if (preview!==undefined) {
        const {checked_at,proof}=fields(preview,['checked_at','proof']);
        if (typeof checked_at!=='number' || !Number.isSafeInteger(checked_at) || checked_at>at || at-checked_at>=day ||
          previewProof(proposal,checked_at,start?.id)!==proof) return changed();
      }
      // Update this exact unapproved revision only after a fresh inspection.
      // The transaction retains its old review on conflict or failed input.
      if (prior) proposal.view.revision=prior.view.revision;
      const other = usingPattern(token(s));
      if (other && other.id!==prior?.view.id) {
        if (prior && !changing) return fail('Another check already uses these settings.');
        const existing = open(other);
        let withdrawn = false;
        if (existing.view.state === 'review' && existing.origin) {
          try { deps.origin(existing.origin); }
          catch (err) {
            if (!(err instanceof RpcError) || err.code !== 'conflict') throw err;
            withdrawn = true;
          }
        }
        if (!withdrawn) {
          if (changing) return fail('Another check already uses that meeting. Open it in Automation.');
          if (s.kind==='invoices' && s.action==='remind_once' && (existing.origin!==start?.id ||
              existing.fromList!==proposal.fromList || existing.binding!==proposal.binding || !mayShow(existing)))
            return fail('Review or discard the earlier reminder in Automation first.');
          if (existing.view.state === 'review' && hash(existing.selection) !== hash(s))
            return fail('Finish or discard the existing review before changing these settings.');
          return existing.view;
        }
        db.prepare("DELETE FROM automation_monitors WHERE workspace=? AND id=? AND state='review'")
          .run(workspace,existing.view.id);
      }
      replaceMeeting?.(proposal.view.title);
      if (start) {
        proposal.origin = start.id;
        proposal.view.session_id = start.session_id;
        proposal.view.message_id = start.message_id;
      }
      return save(proposal,at);
    }
    const { id, revision } = fields(input,['action','id','revision']);
    const ref = readRef({id,revision});
    const state = read(ref.id);
    const { view:v, selection:s } = state;
    if (action==='refresh') {
      // Explicit refresh may update a changing list or balance. A replacement
      // record, account or calendar occurrence needs a new selection.
      requirePending(state,ref.revision,at);
      let selection=s;
      if (s.kind==='commitments' && s.watches && state.watchIdentity) {
        const current=watched(s,state.watchIdentity);
        selection={...s,watches:s.watches.map((w,i)=>({id:w.id,revision:current[i]!.revision}))};
      }
      const fresh=inspect(selection,at,v.id,undefined,undefined,state.fromList);
      if (fresh.occurrence!==state.occurrence || fresh.project?.created!==state.project?.created ||
          fresh.watchIdentity!==state.watchIdentity || fresh.invoices?.source!==state.invoices?.source)
        return changed();
      if (s.kind==='invoices' && s.action!=='report') {
        const original=state.invoices!.rows;
        if (fresh.invoices!.rows.some((r,i)=>r.id!==original[i]?.id || r.identity!==original[i]?.identity || r.key!==original[i]?.key))
          return changed();
      }
      fresh.view.revision=v.revision;
      if (state.origin) {
        fresh.origin=state.origin;
        fresh.view.session_id=v.session_id;
        fresh.view.message_id=v.message_id;
      }
      return save(fresh,at);
    }
    if (action === 'activate' && state.receipt === ref.revision) return v;
    if (ref.revision !== v.revision) return changed();
    if (action === 'acknowledge') {
      for (const n of v.notices) n.seen = true;
    } else if (action === 'stop' || action === 'pause') {
      if (action === 'pause' ? v.state !== 'active' : v.state === 'stopped' || v.state === 'ended') return changed();
      if (s.kind === 'project') projects.stop(v.id);
      if (s.kind === 'protection' && action === 'stop' && v.state !== 'review')
        (deps.protection ?? unavailable()).remove(v.id);
      if (s.kind === 'invoices' && s.action === 'reminders')
        deps.invoices?.claims.control(v.id,action === 'pause' ? 'paused' : 'released');
      v.state = action === 'pause' ? 'paused' : 'stopped';
      delete v.next_at;
      delete v.expires_at;
    } else if (action === 'activate' || action === 'resume') {
      if (s.kind==='invoices' && s.action==='remind_once') return changed();
      const first = action === 'activate';
      if (first ? v.state !== 'review' || (v.expires_at ?? 0) <= at : !['held','paused'].includes(v.state)) return changed();
      if (first && state.origin) deps.origin(state.origin);
      if (!deps.activate() || zone() !== v.time_zone) return unavailable();
      if (s.kind === 'invoices' && !first) {
        if (!deps.allowed(s.kind)) return unavailable();
        (deps.invoices ?? unavailable()).start(s,v,state.invoices!,at,false);
        v.state = 'active';
        return save(state,at);
      }
      const live = recheck(state,at,first);
      if (first) {
        if (s.kind === 'protection') deps.protection!.start(v.id,s.desk);
        state.receipt = ref.revision;
        v.activated_at = at;
        delete state.origin;
      }
      if (s.kind === 'project' && live.project) {
        if (state.project?.created !== live.project.created) return changed();
        projects.start(v.id,s.project_id);
        state.project = live.project;
        if (first && s.backlog === 'include') {
          const past = new Set(live.project.members.filter(m => m.past).map(m => m.id));
          const {rows} = projects.read(s.project_id,at,zone());
          if (past.size) notice(v,at,'Already overdue',describe(rows,live.project,past));
        }
      }
      if (s.kind === 'invoices') {
        state.invoices = live.invoices!;
        deps.invoices!.start(s,v,state.invoices,at,true);
      }
      v.state = 'active';
      v.title = live.view.title;
      v.steps = live.view.steps;
      v.next_at = live.view.next_at!;
      delete v.expires_at;
    } else return changed();
    return save(state,at,v.state === 'active' && s.kind === 'meeting' ? Math.min(at+minute,v.next_at!) : undefined);
  }).immediate;
  // Commit the exact approval before leaving SQLite. Reload both the
  // invoice and the sender at the mail provider's final handoff too.
  const consume=db.transaction((input:MonitorCommand)=>{
    const {id,revision,action}=fields(input,['id','revision','action']);
    const ref=readRef({id,revision}), state=read(ref.id), v=state.view, at=now();
    if (action!=='send_once' || !v.one_reminder || state.selection.kind!=='invoices'
      || state.selection.action!=='remind_once') return changed();
    if (state.receipt===ref.revision && v.state==='ended') return {previous:state};
    requirePending(state,ref.revision,at);
    if (!deps.activate()) return unavailable();
    const mail=recheck(state,at,true).invoices?.mail ?? changed();
    deps.invoices!.claims.reserveOnce(mail.key,v.id);
    const {origin}=state, expires=v.expires_at!;
    state.receipt=ref.revision;
    v.state='ended';
    v.one_reminder='unknown';
    delete v.expires_at;
    delete state.origin;
    save(state,at);
    return {mail,state,origin,expires};
  }).immediate;
  const sendOnce=async(input:MonitorCommand,owner:()=>void)=>{
    owner();
    const approved=consume(input);
    if (approved.previous) return present(approved.previous.view,mayShow(approved.previous));
    const {state,mail,origin,expires}=approved, id=state.view.id;
    const claims=deps.invoices!.claims;
    const check=db.transaction(()=>{
      owner();
      const current=read(id), at=now();
      if (!deps.activate() || at>=expires || zone()!==state.view.time_zone ||
        current.receipt!==state.receipt || current.view.one_reminder!=='unknown' ||
        current.binding!==state.binding || !mayShow(current)) return changed();
      if (origin) deps.origin(origin);
      recheck(current,at,true);
    }).deferred;
    const result=await claims.dispatchOnce(id,mail,check);
    const finished=db.transaction(()=>{
      const current=read(id), v=current.view;
      if (current.receipt!==state.receipt || v.one_reminder!=='unknown') return changed();
      claims.finishOnce(id,result);
      v.one_reminder=result;
      const at=now();
      notice(v,at,result==='sent' ? 'Mailbox accepted one reminder' :
        result==='not_sent' ? 'Reminder not sent' : 'Check Sent mail before doing anything else',
        [result==='unknown' ? 'Delivery is uncertain. Recued will not retry.' : 'No follow-up is scheduled.'],result!=='sent');
      return save(current,at);
    }).immediate();
    owner();
    return present(finished,mayShow(read(id)));
  };
  const update = (state:State, at:number) => {
    const {view:v,selection:s} = state;
    if ((s.kind === 'commitments' || (s.kind === 'invoices' && s.action === 'report'))
      && pastReportEnd(s.timing, v.time_zone, at)) {
      delete v.next_at;
      v.state = 'ended';
      return;
    }
    if (zone() !== v.time_zone) return fail('Your time zone changed. Review the schedule.');
    if (!deps.activate() || !deps.allowed(s.kind)) return unavailable();
    if (s.kind === 'protection') {
      const block = protectedBlock(state);
      if (s.repeat === 'once' && block.end <= at) {
        deps.protection!.remove(v.id);
        delete v.next_at;
        v.state = 'ended';
        notice(v,at,'Protected time ended',['Your booking routine now uses its usual availability.']);
      } else v.next_at = at+minute;
    } else if (s.kind === 'project') {
      const { snapshot,titles } = projects.advance(v.id,state.project!,at,zone());
      state.project = snapshot;
      if (titles.length) notice(v,at,'New overdue tasks',titles);
      v.next_at = at + minute;
    } else if (s.kind === 'meeting') {
      const event = deps.meeting?.(s.event,at);
      if (!event) return unavailable();
      const link = calendarMeetingEntryHref(s.event);
      if (event.cancelled) {
        if (state.occurrence !== event.identity) return changed();
        notice(v,at,'Meeting cancelled',['Skipped the check.'],false,link);
        v.state = 'ended';
        delete v.next_at;
      } else {
        if (!event.note || hash([event.identity,event.note.key]) !== state.binding)
          return fail('The meeting or its note changed. Check the link before continuing.');
        v.next_at = event.end + s.minutes * minute;
        v.title = event.title;
        v.steps[0] = meetingWindow(s.event.slug,event,zone());
        if (at < v.next_at) return Math.min(at + minute,v.next_at);
        const items = meetingCandidates(event.note.body);
        notice(v,at,items.length ? 'Possible commitments · Review who owns each item' : 'Review meeting notes',
          items.length ? items : ['No open checklist items found. Review the notes for promises in the conversation.'],false,link);
        v.state = 'ended';
        delete v.next_at;
      }
    } else if (s.kind === 'invoices') {
      const next = (deps.invoices ?? unavailable()).advance(s,v,state.invoices!,at,
        (headline,items,issue) => notice(v,at,headline,items,issue));
      if (next) v.next_at = next;
      else { delete v.next_at; v.state = 'ended'; }
    } else {
      const items = commitmentItems(commitments(),watched(s,state.watchIdentity),v.time_zone);
      notice(v,at,'Open commitments',items);
      const next = nextCheck(s.timing,zone(),at);
      if (next) v.next_at = next;
      else { delete v.next_at; v.state = 'ended'; }
    }
    return v.next_at;
  };
  // An interrupted scan must not commit partial admissions or consume a
  // transition before the whole result is durable. Use a savepoint inside
  // the same write lock so a failed read can still leave a visible hold.
  const advance = db.transaction(update);
  const run = db.transaction((id:string, at:number) => {
    const row = db.prepare("SELECT * FROM automation_monitors WHERE workspace=? AND id=? AND state='active' AND next_check<=?")
      .get(workspace,id,at) as Row | undefined;
    if (!row) return;
    let state = open(row);
    let poll: number | undefined;
    try { poll = advance(state,at); }
    catch (err) {
      state = open(row);
      state.view.state = 'held';
      delete state.view.next_at;
      if (state.project) projects.stop(id);
      if (state.invoices) deps.invoices?.claims.control(id,'paused');
      notice(state.view,at,'Check paused',[err instanceof RpcError ? err.message : 'The source could not be verified. Review this check.'],true);
    }
    save(state,at,poll);
  }).immediate;
  const tick = (closed:()=>boolean) => {
    const at = now();
    if (closed() || !deps.key()) return;
    clean(at);
    const ids = db.prepare("SELECT id FROM automation_monitors WHERE workspace=? AND state='active' AND next_check<=? ORDER BY next_check LIMIT 50")
      .pluck().all(workspace,at) as string[];
    runDueChecks(ids, () => closed() || !deps.key(), id => run(id, at));
  };
  // Apply the same disclosure rules to replayed receipts and control
  // responses as to the list. Keep stop available after access is revoked.
  const restricted = (v:AutomationMonitor):AutomationMonitor => ({
    ...v, can_activate:false, title:'Check access to ' + v.kind, notices:[],
    steps:v.kind === 'protection'
      ? ['Calendar access unavailable. New bookings are held. Removing protection releases this restriction.']
      : ['This source is unavailable. You can stop this check.'],
  });
  const present = (v:AutomationMonitor, allowed:boolean) => {
    if (!allowed) return restricted(v);
    return v.state === 'review' ? {...v,can_activate:deps.activate(),...(deps.preview?.()!==false && {can_rehearse:true as const})} : v;
  };
  const mayShow = ({selection:s,watchIdentity,invoices}:State) => {
    if (!deps.allowed(s.kind)) return false;
    if (s.kind === 'invoices') return !!invoices?.source && invoices.source === deps.invoices?.source()
      && (s.action!=='remind_once' || !!invoices.mail && !!deps.invoices.claims.mayShowOnce(s,invoices.mail.sender));
    if (s.kind !== 'commitments' || !s.watches) return true;
    try { return !!watchIdentity && watched(s,watchIdentity).length === s.watches.length; }
    catch { return false; }
  };
  const status = ():MonitorStatus => {
    const at = now();
    const kinds: MonitorSelection['kind'][] = ['project','commitments',...(deps.meeting ? ['meeting' as const] : [])];
    if (deps.invoices) kinds.push('invoices');
    if (deps.protection?.available()) kinds.push('protection');
    const available = kinds.filter(k => deps.allowed(k));
    const rows = db.prepare(`SELECT * FROM automation_monitors WHERE workspace=? AND
      (state IN ('active','paused','held') OR state='review' AND changed_at>? OR state='ended' AND changed_at>?)
      ORDER BY changed_at DESC`).all(workspace,at-day,at-30*day) as Row[];
    const entries = rows.flatMap(row => {
      const state = open(row), v = state.view;
      if (state.origin) {
        try { deps.origin(state.origin); } catch { return []; }
      }
      const allowed=available.includes(v.kind) && mayShow(state);
      const view=present(v,allowed);
      if (allowed && v.state==='review' && state.origin && state.selection.kind==='meeting')
        view.meeting_minutes=state.selection.minutes;
      return [view];
    });
    return {available,entries,
      ...(available.includes('meeting') && deps.changeMeeting && deps.preview?.()!==false && {can_change_meeting:true as const}),
      ...(available.includes('commitments') && deps.replies?.allowed() && {can_include_watches:true as const}),
      ...(available.includes('protection') && {routines:deps.protection!.choices()}),
      ...(available.includes('invoices') && {invoice_senders:deps.invoices!.claims.senders(),
        ...(deps.invoices!.claims.canSendOnce() && {can_remind_once:true as const,
          ...(deps.preview?.()!==false && {can_preview_overdue:true as const})})})};
  };
  return { command:(input:MonitorCommand) => {
    const view = command(input);
    return present(view,mayShow(read(view.id)));
  }, tick, status, rehearse, previewOverdue, sendOnce };
};
