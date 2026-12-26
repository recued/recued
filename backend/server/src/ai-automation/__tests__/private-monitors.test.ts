import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID, RpcError, type AutomationMonitor, type MonitorSelection } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../storage/work-entity-store.js';
import { createMailFollowUpFixture } from '../../__tests__/fixtures/mail-follow-up-fixture.js';
import { createPrivateMonitors, type MonitorDeps } from '../private-monitors.js';
import type { MeetingReader } from '../meeting-monitor.js';

const start = Date.parse('2026-12-15T18:00:00Z');
const minute = 60_000, zone = 'America/Los_Angeles';
const clean: Database.Database[] = [];
afterEach(() => { for (const db of clean.splice(0)) db.close(); });
const fixture = (origin?: MonitorDeps['origin'],replies?:MonitorDeps['replies']) => {
  const db = new Database(':memory:');
  clean.push(db);
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  const key = randomBytes(32);
  let time = start, enabled = true;
  for (const kind of ['task','project','commitment'] as const) work.registerSource({
    id:RECUED_BUILTIN_SOURCE_ID(kind),top_tier_kind:kind,source_kind:'builtin',source_label:'Recued',write_capable:true,registered_at:time });
  const event:ReturnType<MeetingReader> = {title:'Review',identity:'motion',start,end:start+minute,cancelled:false,
    note:{key:'original',title:'Minutes',body:'- [x] Done\n- [ ] Call Jo\n> - [ ] A quote\n- [ ] 打電話'}};
  const boot = () => createPrivateMonitors({db,work,workspace:'owner',key:()=>key,zone:()=>zone,now:()=>time,
    ...(replies && {replies}),allowed:()=>enabled,activate:()=>true,origin:origin ?? (()=>{throw new Error();}),meeting:()=>event});
  const api = boot();
  const review = (selection:MonitorSelection) => api.command({action:'review',time_zone:zone,selection});
  const activate = (v:AutomationMonitor) => api.command({action:'activate',id:v.id,revision:v.revision});
  const tick = (at:number) => {
    time = at;
    const service = boot();
    service.tick(()=>false);
    service.tick(()=>false);
    return service.status().entries[0]!;
  };
  const project = work.writeProject({title:'Summer',source_id:'recued.project'},start);
  const task = (title:string, due_at:number) => work.writeTask({source_id:'recued.task',title,due_at,parent_project_id:project.id},start);
  return {db,work,api,event,review,activate,tick,task,project,boot,allow:(yes:boolean)=>{ enabled=yes; }};
};
const meeting:MonitorSelection = {kind:'meeting',event:{slug:'mine',record_id:'first'},minutes:10};

it('runs the next monitor after a failed save and retries only the rolled back notice',()=>{
  const f=fixture();
  const add=(time:string)=>f.activate(f.review({kind:'commitments',timing:{kind:'daily',time}}));
  const first=add('11:00'),later=add('11:15');
  f.db.exec(`CREATE TEMP TRIGGER interrupt_notice BEFORE UPDATE ON automation_monitors
    WHEN OLD.next_check=${first.next_at} BEGIN SELECT RAISE(ABORT,'notice write failed'); END`);
  expect(()=>f.tick(later.next_at!)).toThrow('notice write failed');
  const notices=(id:string)=>f.boot().status().entries.find(row=>row.id===id)!.notices;
  expect(notices(first.id)).toHaveLength(0);
  expect(notices(later.id)).toHaveLength(1);
  f.db.exec('DROP TRIGGER interrupt_notice');
  f.tick(later.next_at!);
  expect(notices(first.id)).toHaveLength(1);
  expect(notices(later.id)).toHaveLength(1);
});

it('ends a commitment report on restart after its last day, including when the source is unavailable', () => {
  const f=fixture();
  f.activate(f.review({kind:'commitments',timing:{kind:'daily',time:'09:00',through:'2026-12-17'}}));
  f.allow(false);
  const expired=f.tick(Date.parse('2026-12-18T00:00-08:00'));
  expect(expired.state).toBe('ended');
  f.allow(true);
  const after=f.tick(Date.parse('2026-12-18T09:00-08:00'));
  expect(after.notices).toEqual([]);
  expect(after.next_at).toBeUndefined();
});

it('distinguishes both readings of a repeated hour and checks the exact start before approval',()=>{
  const f=fixture();
  // The same title and clock time, an hour apart. Keep the end fixed.
  f.event.start=Date.parse('2027-11-07T01:30:00-07:00');
  f.event.end=Date.parse('2027-11-07T01:45:00-08:00');
  const first=f.review(meeting);
  f.event.start+=60*minute;
  expect(()=>f.activate(first)).toThrow(/changed/);
  const second=f.api.command({action:'refresh',id:first.id,revision:first.revision});
  expect(second.steps[0]).not.toBe(first.steps[0]);
  expect(second.next_at).toBe(first.next_at);
  f.event.start+=1000;
  expect(()=>f.activate(second)).toThrow(/changed/);
  f.event.start-=1000;
  expect(f.activate(second).state).toBe('active');
});

it('follows a moved end once and shows candidate items without touching tasks', () => {
  const f = fixture();
  const preview = f.review(meeting);
  const ref={id:preview.id,revision:preview.revision};
  const checked=f.boot().rehearse(ref);
  expect(checked.items).toEqual(['Call Jo','打電話']);
  expect(f.api.status().entries[0]).toMatchObject({state:'review',revision:ref.revision,notices:[]});
  f.event.end+=minute;
  expect(()=>f.api.rehearse(ref)).toThrow(/changed/);
  f.event.end-=minute;
  expect(f.activate(preview)).toEqual(f.activate(preview));
  expect(()=>f.api.rehearse(ref)).toThrow(/changed/);
  f.event.end += 20 * minute;
  expect(f.tick(start + 11 * minute)).toMatchObject({state:'active',notices:[],next_at:start + 31 * minute});
  const final = f.tick(start+31*minute);
  expect(final.state).toBe('ended');
  expect(final.notices.map(n => n.items)).toEqual([checked.items]);
  expect(f.work.listTasks()).toEqual([]);
});

it('skips cancellation and refuses to substitute another note or event', () => {
  for (const change of ['cancel','link','identity']) {
    const f = fixture();
    f.activate(f.review(meeting));
    if (change === 'cancel') f.event.cancelled = true;
    else if (change === 'link') f.event.note!.key = 'other';
    else f.event.identity = 'new';
    const result = f.tick(start+12*minute);
    expect(result.state).toBe(change === 'cancel' ? 'ended' : 'held');
    expect(JSON.stringify(result.notices)).not.toContain('Call Jo');
  }
});

it('counts only tasks in the reviewed project and keeps that scope on activation',()=>{
  const f=fixture();
  f.work.writeTask({source_id:'recued.task',title:'Outside the project',due_at:start+minute},start);
  f.task('Only project task',start+minute);
  const review=f.review({kind:'project',project_id:f.project.id,backlog:'exclude'});
  expect(review.steps[0]).toMatch(/\b1 local task\b/);
  expect(f.activate(review).steps).toEqual(review.steps);
  expect(f.tick(start+2*minute).notices[0]?.items).toEqual(['Only project task · Overdue']);
});

it.each(['include','exclude'] as const)('rehearses the %s backlog decision without consuming any project changes',backlog=>{
  const f=fixture();
  f.task('Order samples',start-1);
  f.task('Later',start+minute);
  const review=f.review({kind:'project',project_id:f.project.id,backlog});
  expect(review.steps[0]).toMatch(/\b2 local tasks\b/);
  const ref={id:review.id,revision:review.revision};
  const writes=()=>f.db.prepare('SELECT total_changes()').pluck().get();
  const before=writes();
  const sample=f.api.rehearse(ref);
  expect(sample.items).toEqual(backlog==='include' ? ['Order samples · Overdue'] : []);
  expect(JSON.stringify(sample)).not.toContain('Later');
  expect(writes()).toBe(before);
  expect(()=>f.api.rehearse({...ref,revision:ref.revision+1})).toThrow();
  expect(f.activate(review).notices.flatMap(n=>n.items)).toEqual(sample.items);
  expect(f.tick(start+2*minute).notices[0]?.items).toEqual(['Later · Overdue']);
});

it('limits the visible sample without limiting the reviewed report, and never extends an expired review',()=>{
  const f=fixture();
  for (let i=0;i<51;i++) f.work.writeCommitment({source_id:'recued.commitment',
    statement:'Bring sample '+i,direction:'outbound',derivation:'user_declared'},start);
  const input={kind:'commitments',timing:{kind:'daily',time:'11:00'}} as const;
  const plan=f.review(input);
  const ref={id:plan.id,revision:plan.revision};
  const sample=f.api.rehearse(ref);
  expect(sample.items).toHaveLength(50);
  expect(sample.detail).toContain('first 50 of 51');
  const pending=f.review({kind:'commitments',timing:{kind:'daily',time:'13:00'}});
  f.activate(plan);
  expect(f.tick(start+60*minute).notices[0]?.items).toHaveLength(51);
  f.tick(start+1440*minute);
  const expired={id:pending.id,revision:pending.revision};
  expect(()=>f.api.rehearse(expired)).toThrow();
  expect(()=>f.api.command({action:'refresh',...expired})).toThrow();
});

it('withholds the entire rehearsal if a source, grant or original review changes',()=>{
  const f=fixture();
  const plan=f.review({kind:'commitments',timing:{kind:'daily',time:'11:00'}});
  const ref={id:plan.id,revision:plan.revision};
  expect(f.api.rehearse(ref).items).toEqual(['No pending local commitments.']);
  expect(()=>f.api.rehearse({...ref,selection:{kind:'meeting'}})).toThrow();
  f.allow(false);
  expect(()=>f.api.rehearse(ref)).toThrow(/permissions/);
  f.allow(true);
  f.work.writeCommitment({source_id:'recued.commitment',statement:'Private',direction:'internal',derivation:'user_declared'},start);
  expect(()=>f.api.rehearse(ref)).toThrow(/changed/);
  expect(()=>f.activate(plan)).toThrow(/changed/);
  expect(f.api.status().entries[0]).toMatchObject({state:'review',revision:plan.revision,notices:[]});
  const refreshed=f.api.command({action:'refresh',...ref});
  expect(refreshed).toMatchObject({id:ref.id,revision:ref.revision+1,state:'review',notices:[]});
  expect(()=>f.api.command({action:'refresh',...ref})).toThrow();
  expect(()=>f.activate(plan)).toThrow();
  const active=f.activate(refreshed);
  expect(()=>f.api.command({action:'refresh',id:active.id,revision:active.revision})).toThrow();
});

it('skips the backlog, recovers missed transitions after restart and holds a broken journal', () => {
  const f = fixture();
  f.task('Backlog',start-1);
  const task = f.task('Later',start+minute);
  const rule = {kind:'project',project_id:f.project.id,backlog:'exclude'} as const;
  const job = f.activate(f.review(rule));
  expect(f.review(rule).id).toBe(job.id);
  f.work.writeTask({...task,done:true},start+minute*2);
  f.task('Another',start+minute*3);
  const current = f.tick(start+minute*5);
  expect(current.notices).toHaveLength(1);
  expect(current.notices[0]?.items).toEqual(['Later · No longer overdue','Another · Overdue']);
  expect(f.tick(start+minute*6).notices).toEqual(current.notices);
  const added = f.task('After',start+minute*7);
  f.db.exec('DELETE FROM automation_project_changes');
  const stopped = f.tick(start+minute*9);
  expect(stopped.state).toBe('held');
  expect(stopped.notices[0]?.issue).toBe(true);
  expect(stopped.notices[0]?.items.join()).not.toContain(added.title);
});

it('rejects changed project baselines and skips changes during an explicitly paused interval', () => {
  const f = fixture();
  const rule = {kind:'project',project_id:f.project.id,backlog:'include'} as const;
  const original = f.review(rule);
  f.task('Added',start-1);
  expect(()=>f.activate(original)).toThrow();
  f.api.command({ action:'stop', id:original.id, revision:original.revision });
  const job = f.activate(f.review(rule));
  expect(job.notices[0]?.items).toEqual(['Added · Overdue']);
  const held = f.api.command({ action:'pause', id:job.id, revision:job.revision });
  f.task('During pause',start);
  f.api.command({ action:'resume', id:job.id, revision:held.revision });
  expect(f.tick(start+2*minute).notices).toEqual(job.notices);
});

it('withdraws a deleted Chat review without blocking a fresh review of the same report',()=>{
  let deleted=false;
  const f = fixture(id=>{
    if(deleted) throw new RpcError('conflict','Gone',409);
    return {id,session_id:'s',message_id:'m',kind:'request',titles:[],monitor:{kind:'commitments'}};
  });
  const selection = {kind:'commitments',timing:{kind:'daily',time:'11:00'}} as const;
  const first = f.api.command({action:'review',time_zone:zone,start_id:'saved',selection});
  expect(first.message_id).toBe('m');
  deleted=true;
  expect(()=>f.activate(first)).toThrow();
  expect(f.api.status().entries).toEqual([]);
  const second=f.review(selection);
  expect(second.id).not.toBe(first.id);
  expect(f.activate(second).state).toBe('active');
  expect(()=>f.activate(first)).toThrow();
});

it('edits only the pending Chat review and reserves the new time across restart',()=>{
  const f=fixture(id=>({id,session_id:'chat',message_id:'answer',kind:'request',titles:[],monitor:{kind:'commitments'}}));
  const plan=(time:string)=>({action:'review' as const,time_zone:zone,start_id:'here',
    selection:{kind:'commitments' as const,timing:{kind:'daily' as const,time}}});
  const original=f.api.command(plan('11:00'));
  const replaces={id:original.id,revision:original.revision};
  const update={...plan('14:00'),replaces};
  expect(()=>f.api.command({...update,start_id:'elsewhere'})).toThrow();
  expect(()=>f.api.command({...update,selection:{kind:'project',backlog:'exclude',project_id:f.project.id}})).toThrow();
  const conflict=f.api.command(plan('15:00'));
  expect(()=>f.api.command({...plan('15:00'),replaces})).toThrow();
  expect(f.api.status().entries.map(r=>r.id).sort()).toEqual([conflict.id,original.id].sort());
  const edited=f.api.command(update);
  expect(edited.id).toBe(original.id);
  expect(edited.revision).toBeGreaterThan(original.revision);
  const fresh=f.boot();
  expect(()=>fresh.command({action:'activate',...replaces})).toThrow();
  expect(fresh.command(plan('14:00')).id).toBe(edited.id);
  expect(fresh.command(plan('11:00')).id).not.toBe(edited.id);
  f.activate(edited);
  expect(()=>fresh.command({...plan('12:00'),replaces:{id:edited.id,revision:edited.revision+1}})).toThrow();
  expect(fresh.status().entries.filter(v=>v.state==='active')).toMatchObject([{id:edited.id,next_at:edited.next_at}]);
});

it('rejects a changed watch before activation and refuses an unreadable saved watch', async () => {
  const mail = createMailFollowUpFixture();
  try {
    const first = await mail.service.start(mail.request(), 'owner');
    const f = fixture(undefined,{allowed:()=>true,read:mail.service.reportWatch});
    const selected = {kind:'commitments' as const,timing:{kind:'daily' as const,time:'11:00'},
      watches:[{id:first.id,revision:first.revision}]};
    const review = f.review(selected);
    const ref={id:review.id,revision:review.revision};
    expect(f.api.rehearse(ref).items.join(' ')).toContain('Waiting for a reply');
    await mail.service.cancel({id:first.id,expected_revision:first.revision});
    expect(()=>f.api.rehearse(ref)).toThrow(/changed/);
    expect(()=>f.activate(review)).toThrow(/changed/);
    const next=f.api.command({action:'refresh',...ref});
    expect(f.api.rehearse({id:next.id,revision:next.revision}).items.join(' ')).toContain('Cancelled');
    expect(mail.draftCount()).toBe(0);
    expect(f.api.status().entries[0]?.state).toBe('review');
    const saved = mail.db.prepare('SELECT ciphertext FROM mail_follow_ups WHERE id=?').pluck().get(first.id) as string;
    const envelope = JSON.parse(saved) as {ciphertext:string};
    envelope.ciphertext = (envelope.ciphertext.startsWith('A')?'B':'A') + envelope.ciphertext.slice(1);
    mail.db.prepare('UPDATE mail_follow_ups SET ciphertext=? WHERE id=?').run(JSON.stringify(envelope),first.id);
    expect(f.api.status().entries[0]).toMatchObject({can_activate:false,notices:[]});
    expect(()=>f.activate(review)).toThrow();
  } finally { mail.dispose(); }
});

it('reads only chosen watch states across a restart and hides results when mail is revoked', async () => {
  const mail = createMailFollowUpFixture();
  try {
    let enabled = true;
    const {service} = mail;
    const first = await service.start(mail.request(), 'owner');
    const second = await service.start(mail.request(mail.now()+3600000,'personal'), 'owner');
    const reads:string[] = [];
    const f = fixture(undefined,{allowed:()=>enabled,read:id=>{reads.push(id);return service.reportWatch(id);}});
    const report = {kind:'commitments',timing:{kind:'daily',time:'11:00'}} as const;
    const watch = {id:first.id,revision:first.revision};
    expect(()=>f.review({...report,watches:[watch,{id:second.id,revision:second.revision}]})).toThrow(/one mailbox/);
    expect(()=>f.review({...report,watches:[watch,watch]})).toThrow(/once/);
    reads.length = 0;
    const choice = f.review({...report,watches:[watch]});
    expect(choice.steps.join(' ')).toContain('work · Renewal');
    const job = f.activate(choice);
    mail.due(first.check_at);
    const current = f.tick(job.next_at!);
    expect(current.notices[0]?.items.join(' ')).toContain('Waiting for a reply');
    expect(mail.draftCount()).toBe(0);
    await service.cancel({id:first.id,expected_revision:first.revision});
    const next = f.tick(current.next_at!);
    expect(next.notices[0]?.items.join(' ')).toContain('Cancelled');
    expect(new Set(reads)).toEqual(new Set([first.id]));
    enabled = false;
    const hidden = f.tick(next.next_at!);
    expect(hidden).toMatchObject({state:'held',notices:[],can_activate:false});
    expect(JSON.stringify(hidden)).not.toContain('Renewal');
    expect(f.api.command({action:'stop',id:hidden.id,revision:hidden.revision}).state).toBe('stopped');
  } finally { mail.dispose(); }
});

it('separates current local commitments by direction and hides results after a revoked grant', () => {
  const f = fixture();
  const input = {kind:'commitments',timing:{kind:'daily',time:'11:00'}} as const;
  f.activate(f.review(input));
  for (const direction of ['inbound','outbound'] as const)
    f.work.writeCommitment({source_id:'recued.commitment',statement:direction,direction,derivation:'user_declared'},start);
  const result = f.tick(start+60*minute);
  expect(result.notices[0]?.items.sort()).toEqual(['I promised · outbound','Waiting on someone · inbound']);
  f.allow(false);
  const held = f.tick(start + 1500*minute);
  expect(held).toMatchObject({state:'held',notices:[]});
  expect(f.api.command({action:'stop',id:held.id,revision:held.revision})).toMatchObject({state:'stopped',notices:[]});
});
