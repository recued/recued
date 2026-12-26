import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { gridCells, type Dish, AI_AUTOMATION_FREE_TIMES_MAX, aiAutomationTurnSource, type DishAiAutomation, type LiveCasesRequest } from '@recued/contracts';
import { createDishStore } from '../dish-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import { createAiAutomationService } from '../ai-automation/ai-automation-service.js';

const dbs: Database.Database[] = [];
afterEach(()=>{ for (const db of dbs.splice(0)) db.close(); });
const day = 86_400_000;
const base = Date.parse('2026-12-08T12:00:00Z');
const start = '2026-12-15T14:00:00Z';
const free = ['2026-12-15T15:00:00Z','2026-12-15T16:00:00Z','2026-12-15T17:00:00Z'];
const automation_id = 'dsh_visits';
const request = {automation_id,review:true};

const world = (automatic=false) => {
  let now = base;
  const db = new Database(':memory:');
  dbs.push(db);
  const key = new Uint8Array(32).fill(7);
  ensureChatSchema(db);
  createChatStore(db,()=>key).createSession({id:'s',now});
  const store = createAiAutomationStore(db,createPreapprovalCodec(()=>key),()=>now);
  const claim = (name:string,dish_id=automation_id) => store.claimSync({
    dish_id,slug:'work',sender:'sam@example.org',thread_id:name,thread_key:'thread:'+name,sender_passed:true,
  }).case.case_id;
  const id=claim('first');
  store.switchPlaybook(id,'booking');
  store.attachChat(id,'s');
  const email={slug:'work',record_id:'mail1'};
  const enqueue = (record_id:string) => {
    const ref={...email,record_id,dish_id:automation_id};
    store.enqueue({...ref,case_id:id});
    store.settle(ref,'queued');
  };
  enqueue('mail1');
  const settings:DishAiAutomation={switched_over:true,grid:{preset:'balanced'},playbook:'booking',model_source_id:'slot_1',
    booking:{app:'calcom',event_type:'42',...(automatic && {prepare_alternatives:true})}};
  const source=aiAutomationTurnSource({settings,dish_id:automation_id,case_id:id,recipe_id:'desk',incident_rank:'normal',sender_check:'pass'});
  const keepDraft=vi.fn().mockResolvedValue(true);
  const openings=(slots:string[])=>({result:{ status:200, headers:{}, result:{status:'success',data:{'2026-12-15':slots.map(start=>({start}))}} }});
  const bookingAppRead=vi.fn().mockResolvedValue(openings(free));
  const mailboxIncarnation=vi.fn<()=>string|undefined>();
  const sendClaimStatus=vi.fn<()=>null|'claimed'|'sent'|'released'>(()=>null);
  const sendMail=vi.fn().mockResolvedValue({sent:true});
  const service=createAiAutomationService({
    sendMail,sendClaimStatus,
    mailboxIncarnation,
    store, now:()=>now, ownAddresses:()=>new Set(), ownerTimeZone:()=> 'UTC',isPaused:()=>false,
    dishById:(id:string)=>({dish_id:id,recipe_id:'desk',enabled:true,ai_automation:settings}),
    dishOfTrigger:()=>({dish_id:automation_id,recipe_id:'desk',enabled:true,ai_automation:settings}),
    readMail:({record_id}:{record_id:string})=>({automatic:record_id==='another-message',from:'sam@example.org',mailbox_address:'me@example.com',reply_to:'from',reads:'unmarked',sender_check:'pass',thread_id:'first'}),
    keepDraft, bookingAppRead,
  } as never);
  const book=(unavailable=false,available=free)=>service.prepareCall({source,attached:[email],tool_name:'case.book',args:{action:'book',start},
    freeTimesOf:async()=> unavailable?{ok:false,reason:'connection_unavailable'}:{ok:true,result:{free:available}}});
  const live=(changes:Partial<LiveCasesRequest>={})=>service.liveCases({...request,...changes});
  const conflict=()=>({automation_id,case_id:id,conflict_id:live().cases[0]!.conflict!.id});
  return {id,db,store,settings,live,claim,book,service,sendMail,sendClaimStatus,keepDraft,bookingAppRead,openings,conflict,enqueue,mailboxIncarnation,advance:(n:number)=>{now+=n;}};
};

it('keeps a real slot conflict separate from a missing calendar and checks the exact draft before saving it in Chat',async()=>{
  const r=world(true);
  await r.book(true);
  expect(r.live().cases[0]?.conflict).toBeUndefined();
  const partial=Array.from({length:AI_AUTOMATION_FREE_TIMES_MAX},(_,i)=>
    new Date(Date.parse(start) - (i+1)*600_000).toISOString()).reverse();
  await r.book(false,partial);
  expect(r.live().cases[0]?.conflict).toBeUndefined();
  expect(await r.book()).toMatchObject({ok:false,reason:'invalid_args'});
  const page=r.live();
  expect(page.counts.attention).toBe(1);
  expect(page.review?.conflicts).toMatchObject({eligible:1,insufficient:0,unknown:0});
  expect(JSON.stringify(page)).not.toMatch(/sam@|mail1/);
  const input=r.conflict();
  await expect(r.service.alternatives({...input,automation_id:'other'})).rejects.toThrow(/changed/);
  const preview=await r.service.alternatives(input);
  expect(preview.body).toContain('15:00');
  expect(preview.body).toBe(page.cases[0]?.conflict?.draft);
  expect(r.bookingAppRead).toHaveBeenCalledWith('calcom','slot.search',expect.objectContaining({'query.eventTypeId':42}));
  expect(r.keepDraft).not.toHaveBeenCalled();
  r.bookingAppRead.mockResolvedValueOnce(r.openings([start,...free]));
  await expect(r.service.alternatives(input)).rejects.toThrow(/available again/);
  r.bookingAppRead.mockResolvedValueOnce(r.openings(free.slice(0,1)));
  await expect(r.service.alternatives(input)).rejects.toThrow(/Fewer than two/);
  r.bookingAppRead.mockResolvedValueOnce(r.openings(free.slice(1)));
  const reviewed={...input,reviewed:preview.body};
  await expect(r.service.alternatives(reviewed)).rejects.toThrow(/openings changed/);
  expect(r.keepDraft).not.toHaveBeenCalled();
  const both=await Promise.allSettled([r.service.alternatives(reviewed), r.service.alternatives(reviewed)]);
  expect(both.filter(call=>call.status==='fulfilled')).toMatchObject([{value:{kept:true}}]);
  expect(r.keepDraft).toHaveBeenCalledWith(expect.objectContaining({body:preview.body,session_id:'s',answers:{slug:'work',record_id:'mail1'}}));
  await expect(r.service.alternatives(reviewed)).rejects.toThrow(/already/);
  expect(r.keepDraft).toHaveBeenCalledOnce();
  r.store.forgetDish(automation_id);
  expect(r.db.prepare('SELECT * FROM ai_automation_lost_times').all()).toHaveLength(0);
});

it('never uses a saved time or reply for a replacement mailbox with the same name', async()=>{
  const r=world(true);
  r.mailboxIncarnation.mockReturnValue('first');
  await r.book();
  const input=r.conflict();
  const preview=await r.service.alternatives(input);
  r.mailboxIncarnation.mockReturnValue('second');
  expect(r.live().cases[0]?.conflict?.draft).toBeUndefined();
  await expect(r.service.alternatives({...input,reviewed:preview.body})).rejects.toThrow(/changed/);
  expect(r.bookingAppRead).toHaveBeenCalledOnce();
  expect(r.keepDraft).not.toHaveBeenCalled();
});

it('withdraws a recovery when new mail arrives while the calendar is being rechecked', async()=>{
  const r=world();
  await r.book();
  expect(r.live().cases[0]?.conflict?.draft).toBeUndefined();
  const input=r.conflict();
  const preview=await r.service.alternatives(input);
  r.bookingAppRead.mockImplementationOnce(async()=>{r.enqueue('mail2');return r.openings(free);});
  await expect(r.service.alternatives({...input,reviewed:preview.body})).rejects.toThrow(/changed/);
  expect(r.keepDraft).not.toHaveBeenCalled();
  expect(r.live().cases[0]?.conflict).toBeUndefined();
});

it('counts confirmed results independently from takeovers and keeps old open cases and tied pages scoped to one desk',()=>{
  const r=world();
  for(let i=0;i<27;i++) r.claim('more'+i);
  r.claim('outside','other');
  r.store.step(r.id,{kind:'booking_made',at:base,action:'book',booking:{id:'private',app:'calcom',start:base+day}});
  expect(r.live().counts.completed).toBe(1);
  r.store.step(r.id,{kind:'take_over',at:base});
  r.advance(31*day);
  const snapshot=r.live();
  expect(snapshot.counts).toMatchObject({working:27,attention:1,completed:0});
  expect(snapshot.outcomes).toEqual([{name:'Booking confirmed',count:1}]);
  expect(JSON.stringify(snapshot)).not.toContain('private');
  const first=r.live({group:'working'});
  const last=r.live({group:'working',cursor:first.next_cursor!});
  expect(new Set([...first.cases,...last.cases].map(row=>row.case_id)).size).toBe(27);
  expect(last.next_cursor).toBeUndefined();
});

it('keeps an actual skip separate from a current check and forgets the fingerprint with the dish',async()=>{
  const r=world();
  const input={automation_id,slug:'work',record_id:'another-message'};
  expect(r.service.explainMail(input)).toEqual({recorded:false,reason:expect.stringMatching(/sent automatically/)});
  const hand = await r.service.hand({...input,origin_execution_source:{
    channel:'reactive',actor:'system',trigger_id:'tr_mail',event_kind:'mail.received',source_recipe:'desk',
  }});
  expect(hand.reason).toBe('automatic_mail');
  expect(r.service.explainMail(input)).toEqual({recorded:true,reason:expect.stringMatching(/sent automatically/)});
  expect(r.service.explainMail({...input,record_id:'mail1'})).toMatchObject({recorded:true,case_id:r.id});
  r.store.settle({dish_id:automation_id,slug:'work',record_id:'mail1'},'dropped',{reason:'taken_over'});
  expect(r.service.explainMail({...input,record_id:'mail1'})).toMatchObject({recorded:true,reason:expect.stringMatching(/took over/)});
  const records=JSON.stringify(r.db.prepare('SELECT * FROM ai_automation_skips').all());
  expect(records).not.toContain(input.record_id);
  r.advance(31*day);
  expect(r.service.explainMail(input).recorded).toBe(false);
  r.store.live.skip(automation_id, input.slug, input.record_id, undefined, 'Ignored');
  r.store.forgetDish(automation_id);
  expect(r.db.prepare('SELECT * FROM ai_automation_skips').all()).toHaveLength(0);
});

it('pages the oldest outstanding cases across automations once even when several decisions are waiting', async () => {
  const r = world();
  await r.book();
  r.advance(1000);
  for (const suffix of ['one','two']) {
    r.db.prepare(`INSERT INTO ai_automation_actions(action_id,case_id,dish_id,session_id,turn_id,tool_name,decision,cell,grid,args_hash,decided_at)
      VALUES(?,?,?,'s','turn','case.reply','ask','ask_every_time','{}','hash',?)`).run(suffix,r.id,automation_id,base);
  }
  for (let i = 0; i < 26; i++) {
    const id = r.claim('job'+i,'team'+(i%2));
    r.store.step(id, { kind:'take_over', at:base+1000 });
  }
  const first = r.service.attention({});
  expect(first.total).toBe(27);
  expect(first.cases[0]).toMatchObject({case_id:r.id,automation_id,since:base,reply_pending:true});
  r.db.prepare("UPDATE ai_automation_actions SET tool_name='work.create' WHERE action_id='one'").run();
  expect(r.service.attention({}).cases[0]?.reply_pending).toBeUndefined();
  expect(r.live().cases[0]?.review?.reply_pending).toBeUndefined();
  r.store.settleAction('one','approved');
  expect(r.service.attention({}).cases[0]?.reply_pending).toBe(true);
  expect(JSON.stringify(first)).not.toMatch(/sam@|mail1/);
  const second = r.service.attention({cursor:first.next_cursor!});
  expect(new Set([...first.cases,...second.cases].map(c=>c.case_id)).size).toBe(27);
  expect(second.next_cursor).toBeUndefined();
});

it('uses the first answer after sending to compare follow-up times, even if more mail arrived later',()=>{
  const r=world();
  r.db.prepare("UPDATE ai_automation_messages SET answered_at=? WHERE record_id='mail1'").run(base);
  const timing=()=>r.store.evidence.impacts(automation_id,base-1,2880).reminders;
  expect(timing().day.unknown).toBe(1);
  r.advance(day/2);
  r.enqueue('same-day');
  r.advance(2*day);
  r.enqueue('more');
  expect(timing().day).toMatchObject({affected:0,unchanged:1,unknown:0});
  r.db.prepare("DELETE FROM ai_automation_messages WHERE record_id='same-day'").run();
  expect(timing().day.affected).toBe(1);
  expect(timing().two_days.unchanged).toBe(1);
});

it('offers a later day, asks about the exact edit and sends once, leaving confirmation to the calendar', async () => {
  const r=world();
  await r.book();
  const input=r.conflict();
  const later='2026-12-16T15:00:00Z';
  r.bookingAppRead.mockImplementation(async (_app,_op,args)=> r.openings(
    args['query.start']==='2026-12-14' ? free.slice(0,1) : [later]));
  const original=await r.service.offer(input);
  expect(original.openings[1]).toContain('16 Dec');
  const body='Hi Sam, '+original.body;
  const edit=await r.service.offer({...input,edit:{review_id:original.review_id,body}});
  expect(r.sendMail).not.toHaveBeenCalled();
  await expect(r.service.offer({...input,confirm:{review_id:edit.review_id,body:'changed'}})).rejects.toThrow(/changed/);
  const send=()=>r.service.offer({...input,confirm:{review_id:edit.review_id,body}});
  const both=await Promise.allSettled([send(),send()]);
  expect(both.filter(s=>s.status==='fulfilled')).toMatchObject([{value:{sent:true}}]);
  expect(r.sendMail).toHaveBeenCalledOnce();
  expect(r.sendMail).toHaveBeenCalledWith('work',expect.objectContaining({to:['sam@example.org'],body_text:expect.stringContaining(body)}));
  expect(r.live().counts.waiting).toBe(1);
  expect(r.live().outcomes).toEqual([]);
  expect(r.service.attention({}).cases).toEqual([]);
  expect(r.store.actionsOfCase(r.id,2)[0]?.outcome).toBe('edited');
});

it('withdraws an offer on a calendar change, a newer message or an expired review',async()=>{
  for(const kind of ['calendar','email','expired']){
    const r=world();
    await r.book();
    const input=r.conflict();
    const {review_id,body}=await r.service.offer(input);
    if(kind==='expired') r.advance(601_000);
    if(kind==='calendar') r.bookingAppRead.mockResolvedValueOnce(r.openings(free.slice(1)));
    if(kind==='email') r.bookingAppRead.mockImplementationOnce(async()=>{ r.enqueue('later');return r.openings(free); });
    await expect(r.service.offer({...input,confirm:{review_id,body}})).rejects.toThrow(/changed/);
    expect(r.sendMail).not.toHaveBeenCalled();
  }
});

it('respects a forbidden send, a blocked sender and a replaced mailbox even with a review id',async()=>{
  for (const change of ['forbid','blocked','mailbox']) {
    const r=world();
    await r.book();
    const input=r.conflict();
    if (change==='forbid') {
      const cells=gridCells(r.settings.grid);
      Object.assign(r.settings,{grid:{preset:'custom',cells:Object.fromEntries(Object.keys(cells).map(key=>[key,Array(5).fill('not_allowed')]))}});
    }
    const {review_id,body}=await r.service.offer(input);
    if (change==='blocked') Object.assign(r.settings,{blocked:['sam@example.org']});
    if (change==='mailbox') r.mailboxIncarnation.mockReturnValue('replacement');
    await expect(r.service.offer({...input,confirm:{review_id,body}})).rejects.toThrow();
    expect(r.sendMail).not.toHaveBeenCalled();
    expect(r.keepDraft).not.toHaveBeenCalled();
  }
});

it('pins transitions to the observed version, seals settings, records no customer text and forgets deleted cases',()=>{
  const r=world();
  const dishes=createDishStore(r.db);
  const dish:Dish={created_at:base,dish_id:automation_id,recipe_id:'desk',publisher_id:'pub',enabled:true,name:'Meetings',
    is_default:true,config_overlay:{},ai_automation:{...r.settings,important:['private@example.org']}};
  dishes.set(dish);
  const first=r.store.evidence.head(automation_id)!;
  expect(first.setup).toBe(1);
  expect(first.snapshot).toBeTruthy();
  expect(first.snapshot).not.toContain('private');
  dishes.set({...dish,name:'Calendar'});
  expect(r.store.evidence.head(automation_id)?.id).toBe(first.id);
  const other=r.claim('versioned');
  r.store.switchPlaybook(other,'booking');
  r.advance(day);
  dishes.set({...dish,ai_automation:r.settings});
  const second=r.store.evidence.head(automation_id)!;
  expect(second.id).not.toBe(first.id);
  r.store.step(other,{kind:'booking_made',at:base+day,action:'book',booking:{id:'secret',app:'calcom',start:base+day*3}});
  const events=()=>r.db.prepare('SELECT * FROM ai_playbook_events WHERE case_id=? ORDER BY seq').all(other);
  expect(events()[0]).toMatchObject({kind:'opened',version:first.id});
  expect(events().at(-1)).toMatchObject({booked:1,version:second.id});
  expect(JSON.stringify(events())).not.toContain('secret');
  r.db.prepare('DELETE FROM ai_automation_cases WHERE case_id=?').run(other);
  expect(events()).toEqual([]);
  dishes.delete(automation_id);
  expect(r.store.evidence.head(automation_id)).toBeUndefined();
});

it('keeps afternoon edits within owner hours and attributes the correction only after a successful send',async()=>{
  const r=world();
  await r.book();
  const input={...r.conflict(),afternoons:true as const};
  r.bookingAppRead.mockResolvedValue(r.openings(['2026-12-15T11:59:00Z','2026-12-15T12:00:00Z','2026-12-15T16:59:00Z','2026-12-15T17:00:00Z']));
  const {review_id,body,openings}=await r.service.offer(input);
  expect(openings.join(' ')).not.toMatch(/11:59|17:00/);
  expect(r.live().review?.afternoons?.corrected).toBe(false);
  await expect(r.service.offer({...r.conflict(),confirm:{review_id,body}})).rejects.toThrow();
  await r.service.offer({...input,confirm:{review_id,body}});
  expect(r.live().review?.afternoons).toMatchObject({unchanged:1,corrected:true});
  expect(r.settings.booking?.afternoons_only).toBeUndefined();
});

it('compares equal periods without leaking late confirmations or counting reminders as payments',()=>{
  const r=world();
  const v=r.store.evidence;
  const first=v.observe(automation_id,r.settings,true);
  const early=r.claim('early');
  r.store.switchPlaybook(early,'booking');
  const step=(id:string,playbook:string,state:string,fields:Record<string,unknown>={})=>{
    r.db.prepare('UPDATE ai_automation_cases SET updated_at=?,life=? WHERE case_id=?')
      .run(base+elapsed,JSON.stringify({playbook,state,...fields}),id);
  };
  let elapsed=0;
  const advance=(n:number)=>{elapsed+=n;r.advance(n);};
  advance(1000);
  r.store.step(early,{kind:'reply_sent',at:base+elapsed,by:'automation',offers_fix:false});
  r.db.prepare(`INSERT INTO ai_automation_actions(action_id,case_id,dish_id,session_id,turn_id,tool_name,decision,cell,grid,args_hash,
    decided_at,settled_at,outcome) VALUES('reply',?,?,'s','turn','case.reply','ask','ask_every_time','{}','hash',?,?,'edited')`)
    .run(early,automation_id,base+500,base+1000);
  advance(5000);
  const waiting=v.results({automation_id,version:first,days:7}).current;
  expect(waiting.unresolved.cases).toEqual([early]);
  expect(waiting.waiting.samples).toBe(0);
  expect(waiting.confirmed.value).toBe(0);
  r.store.step(early,{kind:'message',at:base+elapsed,read:{}});
  r.store.step(early,{kind:'booking_made',at:base+elapsed,action:'book',booking:{id:'verified',app:'calcom',start:base+day}});
  advance(4000);
  const version=v.observe(automation_id,{...r.settings,paused:true});
  advance(10);
  const invoice=r.claim('invoice');
  const quiet=r.claim('quiet');
  step(invoice,'getting_paid','reminded');
  step(quiet,'support','resolved',{resolved_unconfirmed:true});
  advance(9990);
  const input={automation_id,version,compare:first,days:7 as const};
  const report=v.results(input);
  expect(report.beforeTracking).toBe(1);
  expect(report.current.until-report.current.from).toBe(report.prior!.until-report.prior!.from);
  expect(report.prior).toMatchObject({missing:[],unresolved:{value:0},confirmed:{value:1,cases:[early]},timeToApproval:{value:1000},waiting:{value:5000},
    intervention:{value:1},correction:{value:1},actionsPerOutcome:{value:1}});
  expect(report.current).toMatchObject({confirmed:{value:0},actionsPerOutcome:{value:null}});
  expect(report.current.missing.sort()).toEqual([invoice,quiet].sort());
  step(invoice,'getting_paid','paid');
  expect(v.results(input).current.confirmed.value).toBe(0);
  advance(1);
  expect(v.results(input).current.results).toEqual([{label:'Invoice paid',cases:[invoice]}]);
  expect(()=>v.results({...input,version:first})).toThrow(/changed/);
});

it('will not retry an uncertain delivery, including a second review opened before the first send',async()=>{
  const r=world();
  await r.book();
  const input=r.conflict();
  const first=await r.service.offer(input);
  const other=await r.service.offer(input);
  const send=(review:typeof first)=>r.service.offer({...input,confirm:{review_id:review.review_id,body:review.body}});
  r.sendMail.mockImplementationOnce(async()=>{
    r.sendClaimStatus.mockReturnValue('claimed');
    throw new Error('connection lost after submit');
  });
  await expect(send(first)).rejects.toThrow();
  await expect(send(other)).rejects.toThrow(/may have gone out/);
  await expect(r.service.offer(input)).rejects.toThrow(/sent mail/);
  expect(r.sendMail).toHaveBeenCalledOnce();
  expect(r.live().outcomes).toEqual([]);
  r.sendClaimStatus.mockReturnValue('released');
  expect((await r.service.offer(input)).sent).toBe(false);
});

it('closes a quiet wait without counting it as a reply and never mistakes another send for an answer',()=>{
  const r=world();
  const version=r.store.evidence.observe(automation_id,r.settings,true);
  const id=r.claim('support');
  const results=()=>r.store.evidence.results({automation_id,version,days:30}).current;
  r.store.step(id,{kind:'reply_sent',at:base,by:'automation',offers_fix:true});
  r.advance(day);
  r.store.step(id,{kind:'reply_sent',at:base+day,by:'owner',offers_fix:true});
  r.advance(day);
  expect(results().unresolved.cases).toEqual([id]);
  expect(results().waiting.samples).toBe(0);
  r.advance(7*day);
  r.store.step(id,{kind:'timer',at:base+9*day});
  r.advance(1);
  expect(r.store.caseById(id)?.life).toMatchObject({closed:true,resolved_unconfirmed:true});
  expect(results()).toMatchObject({unresolved:{value:0},waiting:{samples:0},confirmed:{value:0}});
});

it('keeps a setup approval out of later comparison windows',()=>{
  const r=world();
  const version=r.store.evidence.observe(automation_id,r.settings,true);
  const id=r.claim('early');
  r.db.prepare(`INSERT INTO ai_automation_actions(action_id,case_id,dish_id,session_id,turn_id,tool_name,decision,cell,grid,args_hash,
    decided_at,settled_at,outcome) VALUES('yes',?,?,'s','turn','case.reply','ask','ask_every_time','{}','hash',?,?,'approved')`)
    .run(id,automation_id,base,base+200);
  r.advance(1000);
  const report=()=>r.store.evidence.results({automation_id,version,days:7});
  expect(report().current.timeToApproval.value).toBe(200);
  r.advance(day*15);
  expect(report().current.timeToApproval.value).toBeNull();
  expect(report().prior?.timeToApproval.value).toBeNull();
});

it('does not attribute a concurrent send to the approved offer or learn from its unsent edit',async()=>{
  const r=world();
  await r.book();
  const input={...r.conflict(),afternoons:true as const};
  const first=await r.service.offer(input);
  const revised=await r.service.offer({...input,edit:{review_id:first.review_id,body:'Hi, '+first.body}});
  // A reply sent from Chat won the mailbox claim after the final review check.
  r.sendMail.mockResolvedValueOnce({already_sent:true,sent_at:base});
  await expect(r.service.offer({...input,confirm:{review_id:revised.review_id,body:revised.body}}))
    .rejects.toThrow(/earlier reply/i);
  expect(r.store.actionsOfCase(r.id,1)[0]?.outcome).toBe('withdrawn');
  expect(r.live().review?.afternoons?.corrected).toBe(false);
  expect(r.db.prepare("SELECT 1 FROM ai_playbook_events WHERE kind='awaiting'").get()).toBeUndefined();
});

it('retires the old confirmation as soon as an edit begins checking availability',async()=>{
  const r=world();
  await r.book();
  const input=r.conflict();
  const first=await r.service.offer(input);
  let resume!:()=>void;
  const calendar=new Promise<void>(resolve=>{resume=resolve;});
  r.bookingAppRead.mockImplementationOnce(async()=>{await calendar;return r.openings(free);});
  const body='Hi, '+first.body;
  const edit=r.service.offer({...input,edit:{review_id:first.review_id,body}});
  const old=r.service.offer({...input,confirm:{review_id:first.review_id,body:first.body}});
  resume();
  const [updated,obsolete]=await Promise.allSettled([edit,old]);
  expect(obsolete.status).toBe('rejected');
  expect(updated).toMatchObject({status:'fulfilled',value:{body,sent:false}});
  expect(r.sendMail).not.toHaveBeenCalled();
});
