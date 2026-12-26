// This file ships in the public tree, which carries no Marketplace packs or recipes. A test that reads one
// from `community/` goes in automation-requests-shipped.test.ts, which the public export leaves out.
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationPreviewInput, AutomationReview, AutomationTiming } from '@recued/contracts';
import { qualifyWorkEntityId } from '@recued/contracts';
import { earlierSchedule } from '../../__tests__/fixtures/earlier-task-schedule.js';
import { invoiceClarification } from '../invoice-clarification.js';
import { createAutomationRequests } from '../automation-requests.js';
import { makeAutomationRequestHandlers } from '../request-rpc-handler.js';
import { requirePreapprovalOwner } from '../../preapproval-handler.js';
import { cleanUp, fixture, friday, once, source_id, start, zone } from '../../__tests__/fixtures/automation-requests.js';
import { nextCheck, readPreview } from '../resolve-request.js';

afterEach(cleanUp);

describe('Private task checks', () => {
  const weeklyReport=(f:ReturnType<typeof fixture>,time='14:30')=>{
    const input=f.request({kind:'weekly',weekday:1,time,through:'2027-01-03',skip_dates:['2026-12-24']});
    input.request.scope={kind:'due_week',source_id};
    f.service.activate(f.preview(input));
    const {id,revision}=f.service.status().jobs[0]!;
    return {id,revision};
  };
  it.each(['09:00','14:30'])('uses the selected weekly filter and saved clock %s once, even across restart',time=>{
    const f=fixture(), service=f.service;
    expect(service.mayReview('saved_once')).toBe(false);
    const saved_report=weeklyReport(f,time), date='2026-12-16';
    f.db.exec("INSERT INTO chat_messages VALUES ('q','s','user'),('a','s','assistant')");
    service.fromAnswer('s','a',{scope:'saved_once',incomplete:{kind:'once',date}},[],[],'q');
    const start=service.status().starts[0]!;
    expect(start.saved_report).toEqual({date});
    expect(()=>service.preview({...f.request(),start_id:start.id})).toThrow();
    const input={saved_report,date,submission_id:'extra',start_id:start.id};
    const review=service.preview(input) as AutomationReview;
    expect(review).toMatchObject({saved_report,message_id:'a',request:{scope:{kind:'due_week',source_id},
      timing:{kind:'once',date,time},time_zone:zone},next_at:Date.parse(date+'T'+time+'-08:00')});
    expect(service.preview(input)).toEqual(review);
    expect(service.status().jobs).toHaveLength(1);
    const ref={id:review.id,revision:review.revision};
    expect(()=>service.preview({...f.request(once,'overwrite'),replaces:ref})).toThrow();
    const receipt=service.activate(ref);
    f.db.close();
    const again=f.boot().service;
    expect(again.activate(ref)).toEqual(receipt);
    f.at(receipt.first_at);
    again.tick(()=>false);
    again.tick(()=>false);
    const jobs=again.status().jobs;
    expect(jobs.find(j=>j.id===saved_report.id)).toMatchObject({status:'active',request:{timing:{kind:'weekly',time}}});
    expect(jobs.find(j=>j.id===receipt.job_id)).toMatchObject({status:'ended',last:{due_at:receipt.first_at}});
    expect(jobs.find(j=>j.id===receipt.job_id)!.last!.tasks).toHaveLength(3);
  });
  it('cannot bypass a paused report that covers this exact time under another weekly schedule',()=>{
    const f=fixture(), saved_report=weeklyReport(f);
    const input={saved_report,date:'2026-12-16',submission_id:'extra'};
    const extra=f.service.preview(input) as AutomationReview;
    const wed=f.request({kind:'weekly',weekday:3,time:'14:30'},'wed');
    wed.request.scope={kind:'due_week',source_id};
    const scheduled=f.service.activate(f.preview(wed));
    f.service.control({id:scheduled.job_id,revision:1,action:'pause'});
    expect(()=>f.service.activate({id:extra.id,revision:extra.revision})).toThrow(/already covers/);
    expect(f.service.status().jobs.map(j=>j.status).sort()).toEqual(['active','paused']);
  });
  it('rejects extra settings, stale sources, duplicate days, exceptions and opt-outs before reading tasks',()=>{
    const f=fixture(), service=f.service, saved_report=weeklyReport(f);
    const input={saved_report,date:'2026-12-16',submission_id:'extra'};
    for (const date of ['2026-12-21','2026-12-24','2027-01-05']) expect(()=>service.preview({...input,date})).toThrow();
    const mixed={...input,request:f.request().request};
    expect(()=>service.preview(mixed)).toThrow();
    const live=service.preview(input) as AutomationReview;
    const stale=service.preview({...input,date:'2026-12-17',submission_id:'later'}) as AutomationReview;
    service.activate({id:live.id,revision:live.revision});
    service.control({...saved_report,action:'pause'});
    expect(()=>service.activate({id:stale.id,revision:stale.revision})).toThrow();
    expect(()=>service.preview(input)).toThrow();
    f.at(live.next_at);
    f.listTasks.mockClear();
    service.tick(()=>false);
    expect(f.listTasks).not.toHaveBeenCalled();
    expect(service.status().jobs.find(j=>j.status==='ended')?.last?.issue).toContain('No extra check ran');
  });

  it('keeps the last task result and reads nothing after a missed final day', () => {
    const f=fixture();
    const ref=f.preview(f.request({kind:'daily',time:'09:00',through:'2026-12-18'}));
    f.service.activate(ref);
    f.at(friday-2*86_400_000);
    f.service.tick(()=>false);
    const last=f.service.status().jobs[0]!.last;
    expect(last?.due_at).toBe(friday-2*86_400_000);
    const restart=f.boot();
    f.at(Date.parse('2026-12-19T00:00-08:00'));
    restart.service.tick(()=>false);
    expect(restart.readTask).not.toHaveBeenCalled();
    expect(restart.service.status().jobs[0]).toMatchObject({status:'ended',last});
    expect(restart.service.status().jobs[0]?.next_at).toBeUndefined();
  });

  it('ends an overdue report without opening the book past the inclusive last date', () => {
    const open=vi.fn(()=>[]);
    const f=fixture({identity:()=>'book',open,get:()=>undefined,byRef:()=>{throw Error('Unexpected search');}});
    const selection={kind:'invoices',action:'report',timing:{kind:'weekly',weekday:5,time:'09:00',through:'2026-12-18'}} as const;
    const r=f.service.monitor({action:'review',selection,time_zone:zone});
    f.service.monitor({action:'activate',id:r.id,revision:r.revision});
    open.mockClear();
    f.at(Date.parse('2026-12-19T00:00-08:00'));
    f.service.tick(()=>false);
    expect(open).not.toHaveBeenCalled();
    expect(f.service.status().monitors?.entries[0]).toMatchObject({state:'ended',notices:[]});
  });

  it('shows the local deadline, preserves date-only tasks and rechecks moved deadlines before reuse', () => {
    const {work,service,db,rows} = fixture();
    work.writeTask({source_id,title:'Check proofs',due_at:Date.parse('2026-12-20')},start);
    work.writeTask({source_id,title:'Next week',due_at:Date.parse('2026-12-21')},start);
    const answer = service.reportNow('due_week');
    expect(answer.text).toContain('Order samples · Friday 18 December at 9:00 AM');
    expect(answer.text).toMatch(/Check proofs · Sunday 20 December(?:\n|$)/);
    expect(answer.text).not.toContain('Next week');
    const localized=service.reportNow('due_week','今週が期限のタスクを教えて。');
    expect(localized.revision).toBe(answer.revision);
    expect(localized.text).toContain('Order samples · 2026-12-18（金曜日）09:00');
    expect(localized.text).toMatch(/Check proofs · 2026-12-20（日曜日）(?:\n|$)/);
    expect(localized.text).not.toContain('Next week');
    work.writeTask({...rows[1]!,due_at:friday+3600000},start+1);
    db.prepare("INSERT INTO chat_messages VALUES ('q','s','user'),('a','s','assistant')").run();
    service.fromAnswer('s','a',{scope:'due_week',report:'due_week',verified:answer.revision!},[],[],'q');
    expect(service.status().starts).toEqual([]);
    expect(service.reportNow('due_week').text).toContain('10:00 AM');
  });

  it('withholds whole-book answers for named records, including two clients with the same name', () => {
    const rows=['Sam','Sam','Other client','Garden\nStudio'].map((name,i)=>({id:String(i),identity:'local',revision:1,
      facts:{invoice_key:'invoice-book:'+i,ref:'INV-'+i,client_name:name,client_email:'bill'+i+'@example.test',
        status:'open' as const,currency:'USD',outstanding:'42.0000',due_on:'2026-11-01'}}));
    const {service}=fixture({identity:()=>'book',open:()=>rows,get:()=>rows[0],byRef:()=>rows[0]!});
    for (const words of ['What is SAM’s balance?', '¿Cuánto debe Sam?', 'INV-2?', 'bill3@example.test', 'Garden  Studio', 'INV-938?', 'inv 14', 'other@example.test']) {
      for (const kind of ['invoices','invoice_clients'] as const) {
        const packet=service.reportNow(kind,words);
        expect(packet.revision).toBeUndefined();
        expect(packet.text).not.toMatch(/INV-|Other client|Sam|42\.0000|@/);
      }
    }
    expect(service.reportNow('invoice_clients','Show the same overdue list').revision).toBeTruthy();
    expect(service.reportNow('invoices','Which balances are overdue?').text).toContain('4 overdue');
  });

  it('keeps only matching references from a real report and never refreshes an earlier selection on a short answer',()=>{
    const rows=['Ari','Other','Ari'].map((client_name,i)=>({id:String(i),identity:'book',revision:1,
      facts:{invoice_key:'invoice-book:'+i,ref:'FA/'+i,client_name,status:'open' as const,
        client_email:'bill'+i+'@example.test',currency:'USD',outstanding:'42.0000',due_on:'2026-11-01'}}));
    const open=vi.fn(()=>rows);
    const {service}=fixture({identity:()=>'book',open,get:()=>rows[0],byRef:()=>rows[0]!});
    const named=service.reportNow('invoice_clients').text;
    const basic=service.reportNow('invoices').text;
    const targeted='Follow up with Ari until she pays.';
    const localized=service.reportNow('invoice_clients','Muéstrame los clientes de las facturas vencidas.');
    expect(localized.text).toContain('3 facturas vencidas · Invoice Book');
    expect(localized.text).toContain('FA/0 · Ari · pendiente · USD 42.0000 · vence el 2026-11-01');
    expect(localized.revision).toBe(service.reportNow('invoice_clients').revision);
    expect(invoiceClarification(targeted,localized.text)!.question).toContain('FA/0, FA/2');
    expect(invoiceClarification(targeted,localized.text.replace(' · pendiente · ',' · open · '))!.question).not.toContain('FA/');
    const choice=invoiceClarification(targeted,named)!;
    expect(choice.question).toContain('FA/0, FA/2');
    expect(choice.question).not.toMatch(/FA\/1|Other|42\.0000|USD|@/);
    expect(choice.hint).not.toMatch(/FA|Ari/);
    expect(invoiceClarification(targeted,basic)!.question).not.toContain('FA/');
    const follow='Follow up on all overdue invoices.';
    expect(invoiceClarification(follow,basic.split('\n').slice(0,-1).join('\n'))!.question).not.toContain('FA/');
    const scope=invoiceClarification(follow,basic)!;
    open.mockClear();
    rows[0]!.facts.ref='FA/9';
    const fixed=invoiceClarification('These 3 only',scope.question)!;
    expect(fixed.question).toContain('FA/0, FA/1, FA/2');
    expect(fixed.question).not.toContain('FA/9');
    expect(open).not.toHaveBeenCalled();
  });

  it('keeps client details out of a rehearsal and refuses a changed balance until a new review',async()=>{
    const row={id:'12',identity:'local',revision:1,facts:{invoice_key:'invoice-book:12',ref:'INV-12',
      client_name:'Garden Studio',client_email:'billing@example.test',currency:'USD',status:'open' as const,
      outstanding:'18.2500',due_on:'2026-12-01'}};
    let book:string|undefined='book';
    const f=fixture({identity:()=>book,open:()=>[row],get:()=>row,byRef:()=>row});
    const client={ws:null,realm:'test',instance_id:'phone',client_kind:'webclient' as const,display_name:'Phone',
      connected_at:start,client_token_id:'paired'};
    const plan=f.service.monitor({action:'review',selection:{kind:'invoices',action:'report',timing:once},time_zone:zone});
    const review={id:plan.id,revision:plan.revision};
    const trial=await f.service.rehearse({kind:'monitor',review},client);
    expect(trial.items).toEqual(['INV-12 · open · USD 18.2500 · due 2026-12-01']);
    expect(JSON.stringify(trial)).not.toMatch(/Garden|billing@/);
    row.facts.outstanding='9.0000';
    await expect(f.service.rehearse({kind:'monitor',review},client)).rejects.toThrow(/changed/);
    const updated=f.service.monitor({action:'refresh',...review});
    expect(updated.steps.join(' ')).toContain('USD 9.0000');
    expect(()=>f.service.monitor({action:'activate',...review})).toThrow();
    expect(f.service.status().monitors?.entries).toMatchObject([{state:'review',notices:[]}]);
    book=undefined;
    await expect(f.service.rehearse({kind:'monitor',review:{id:updated.id,revision:updated.revision}},client)).rejects.toThrow();
  });

  it('limits client names to the requested private report and keeps addresses out', () => {
    const row={id:'12',identity:'local',revision:1,facts:{invoice_key:'invoice-book:12',ref:'INV-12',
      client_name:'Garden\nStudio',client_email:'billing@example.test',currency:'USD',status:'open' as const,
      outstanding:'18.2500',due_on:'2026-12-01'}};
    const {service,db}=fixture({identity:()=>'book',open:()=>[row],get:()=>row,byRef:()=>row});
    const normal=service.reportNow('invoices');
    const named=service.reportNow('invoice_clients');
    expect(normal.text).not.toContain('Garden');
    expect(named.text).toContain('INV-12 · Garden Studio · open · USD 18.2500');
    expect(named.text).not.toContain('@');
    expect(normal.revision).not.toBe(named.revision);
    row.facts.client_name='billing@example.test';
    expect(service.reportNow('invoice_clients').text).not.toContain('@');
    db.prepare("INSERT INTO chat_messages VALUES ('q','s','user'),('a','s','assistant')").run();
    service.fromAnswer('s','a',{scope:'invoices',report:'invoice_clients',verified:named.revision!},[],[],'q');
    expect(service.status().starts).toEqual([]);
  });

  it('offers one optional report only on distinct verified days, honours retraction and keeps suppression after a restart', () => {
    const f = fixture();
    const { db, service } = f;
    const ask = (id: string, day: number) => {
      f.at(start + day * 86_400_000);
      db.prepare("INSERT INTO chat_messages VALUES (?,'s','user'),(?,'s','assistant')").run(id, 'a' + id);
      const revision = service.reportNow('due_week').revision!;
      service.fromAnswer('s', 'a' + id, { scope: 'due_week', report: 'due_week', verified: revision }, [], [], id);
      return service.status().starts.find(s => s.message_id === 'a' + id)!.id;
    };
    ask('before', 0);
    service.preferences({ action: 'enable' });
    ask('first', 1);
    ask('second', 2);
    ask('repeat', 2);
    expect(service.status().suggestions?.offers).toEqual([]);
    const third = ask('third', 3);
    expect(service.status().suggestions?.offers).toEqual([third]);
    service.preferences({ action: 'forget', start_id: third });
    expect(service.status().suggestions?.offers).toEqual([]);
    const fourth = ask('fourth', 4);
    db.prepare("DELETE FROM chat_messages WHERE message_id='first'").run();
    expect(service.status().suggestions?.offers).toEqual([]);
    const fifth = ask('fifth', 5);
    expect(service.status().suggestions?.offers).toEqual([fifth]);
    expect(fourth).not.toBe(fifth);
    service.preferences({ action: 'suppress', start_id: fifth });
    ask('next', 6); ask('more', 7); ask('last', 8);
    expect(f.boot().service.status().suggestions).toMatchObject({ suppressed: true, offers: [] });
    service.preferences({ action: 'disable' });
    expect(db.prepare('SELECT count(*) FROM automation_offer_evidence').pluck().get()).toBe(0);
  });

  it('requires a separate opt-in for repeated overdue reports and never carries a review to a replacement book', () => {
    let identity = 'book-1';
    const f = fixture({identity:()=>identity,open:()=>[],get:()=>undefined,byRef:()=>{throw Error('Unexpected search');}});
    const {db,service} = f;
    const ask = (n:number) => {
      f.at(start + n * 86_400_000);
      db.prepare("INSERT INTO chat_messages VALUES (?,'s','user'),(?,'s','assistant')").run('q'+n,'a'+n);
      const receipt = service.reportNow('invoices');
      expect(receipt.text).toContain('0 overdue');
      service.fromAnswer('s','a'+n,{scope:'invoices',report:'invoices',verified:receipt.revision!},[],[],'q'+n);
      return service.status().starts.find(s=>s.message_id==='a'+n)!.id;
    };
    service.preferences({action:'enable'});
    ask(1);ask(2);ask(3);
    expect(db.prepare('SELECT count(*) FROM automation_offer_evidence').pluck().get()).toBe(0);
    service.preferences({action:'include_invoices'});
    ask(4);ask(5);
    expect(service.status().suggestions).toMatchObject({invoices:true,offers:[]});
    const third = ask(6);
    expect(f.boot().service.status().suggestions?.offers).toEqual([third]);
    const selection = {kind:'invoices',action:'report',timing:{kind:'weekly',weekday:1,time:'09:00'}} as const;
    const command = {action:'review',start_id:third,time_zone:zone,selection} as const;
    const review = service.monitor(command);
    expect(service.status().suggestions?.offers).toEqual([]);
    const job = service.monitor({action:'activate',id:review.id,revision:review.revision});
    identity = 'book-2';
    expect(service.status().suggestions).toMatchObject({invoices:false,offers:[]});
    expect(service.status().starts).toEqual([]);
    expect(()=>service.monitor(command)).toThrow(/changed/);
    expect(service.status().monitors?.entries[0]?.title).toBe('Check access to invoices');
    expect(service.monitor({action:'stop',id:job.id,revision:job.revision}).state).toBe('stopped');
    service.preferences({action:'exclude_invoices'});
    expect(db.prepare('SELECT count(*) FROM automation_offer_evidence').pluck().get()).toBe(0);
  });

  it('requires a fresh owner choice for an older repeated Chat review without losing its dates or granting an old approval',()=>{
    const f=fixture();
    const timing={kind:'weekly',weekday:5,time:'16:00',through:'2026-12-27',skip_dates:['2026-12-25']} as const;
    const schedule={...timing,skip_dates:[...timing.skip_dates]};
    f.db.exec("INSERT INTO chat_messages VALUES ('m','s','user'),('a','s','assistant')");
    f.service.fromAnswer('s','a',{scope:'due_week',timing:schedule},[],[],'m');
    const start=f.service.status().starts[0]!;
    const input={...f.request(schedule).request,scope:{kind:'due_week' as const,source_id}};
    const old=f.preview({submission_id:'original',start_id:start.id,request:input});
    earlierSchedule(f,'owner','automation_proposals',old.id);
    const {service}=f.boot();
    expect(()=>service.activate(old)).toThrow(/schedule/i);
    expect(service.status().reviews).toMatchObject([{...old,can_activate:false,needs_schedule_review:true,request:input}]);
    expect(service.taskScheduleSource('s','a')).toBeFalsy();
    const edit={submission_id:'edit',replaces:old,request:input};
    expect(()=>service.preview(edit)).toThrow(/schedule/i);
    expect(service.status().jobs).toEqual([]);
    const review=service.preview({...edit,confirm_schedule:true}) as AutomationReview;
    expect(review).toMatchObject({status:'review',can_activate:true,request:input,revision:2});
    expect(()=>service.activate(old)).toThrow();
    const ref={id:review.id,revision:review.revision};
    const receipt=service.activate(ref);
    const after=f.boot().service;
    expect(after.activate(ref)).toEqual(receipt);
    expect(after.status().jobs).toMatchObject([{receipt,request:input}]);
  });

  it('requires an explicit change to the last day before preview and rechecks earlier daily reviews',()=>{
    const f=fixture(),daily={kind:'daily' as const,time:'17:00',through:'2026-12-24'};
    f.db.exec("INSERT INTO chat_messages VALUES ('one','s','assistant')");
    f.service.fromAnswer('s','one',{scope:'open',timing:daily},[]);
    const start=f.service.status().starts[0]!;
    const changed={...daily,through:'2026-12-30'};
    const preview={start_id:start.id,submission_id:'later',request:{...f.request(changed).request,scope:start.scope!}};
    expect(()=>f.service.preview(preview)).toThrow(/schedule/i);
    expect(()=>f.service.preview({...preview,request:{...preview.request,timing:{kind:'daily',time:daily.time}}})).toThrow(/schedule/i);
    expect(f.boot().service.status()).toMatchObject({starts:[{id:start.id,timing:daily}],reviews:[],jobs:[]});
    const review=f.preview({...preview,confirm_schedule:true});
    earlierSchedule(f,'owner','automation_proposals',review.id,1);
    const {service}=f.boot();
    expect(service.status().reviews).toMatchObject([{can_activate:false,needs_schedule_review:true,request:{timing:changed}}]);
    expect(()=>service.activate(review)).toThrow(/schedule/i);
    expect(service.status().jobs).toEqual([]);
  });

  it('prevents an older daily Chat draft being carried into a new review by auto-preview, quotation or a list edit',()=>{
    const f=fixture(),daily={kind:'daily' as const,time:'10:45'};
    f.db.exec("INSERT INTO chat_messages VALUES ('m','s','user'),('a','s','assistant')");
    f.service.fromAnswer('s','a',{scope:'selected',timing:daily},[],[],'m');
    const start=f.service.status().starts[0]!;
    earlierSchedule(f,'owner','automation_chat_starts',start.id);
    const {service}=f.boot();
    expect(service.status().starts).toMatchObject([{id:start.id,needs_schedule_review:true,timing:daily}]);
    expect(service.quotedTask('s','a')).toBeUndefined();
    expect(service.pendingTaskScope('s','a')).toBeUndefined();
    const input={...f.request(daily),start_id:start.id,start_revision:1};
    expect(()=>service.preview(input)).toThrow(/schedule/i);
    const edited=service.refine({field:'scope',id:start.id,revision:1,time_zone:zone,scope:f.request().request.scope});
    expect(edited).toMatchObject({revision:2,needs_schedule_review:true});
    expect(()=>service.preview({...input,start_revision:2})).toThrow(/schedule/i);
    expect(()=>service.preview({...input,confirm_schedule:true})).toThrow();
    expect(service.status().reviews).toEqual([]);
    const corrected={...input,start_revision:2,confirm_schedule:true as const,request:f.request(once).request};
    const review=service.preview(corrected) as AutomationReview;
    expect(review).toMatchObject({status:'review',can_activate:true,request:corrected.request});
    expect(service.preview(corrected)).toEqual(review);
    expect(()=>service.preview({...corrected,confirm_schedule:undefined})).toThrow();
    f.db.prepare("DELETE FROM chat_messages WHERE message_id='m'").run();
    expect(()=>service.activate({id:review.id,revision:review.revision})).toThrow();
    expect(service.status().jobs).toEqual([]);
  });

  it('can finish an older holiday choice without accepting its repeat or losing the excluded date',()=>{
    const f=fixture();
    f.db.exec("INSERT INTO chat_messages VALUES ('m','s','user'),('a','s','assistant')");
    const daily={kind:'daily' as const,time:'14:30'};
    f.service.fromAnswer('s','a',{scope:'open',incomplete:{...daily,choose_dates:true}},[],[],'m');
    const {id}=f.service.status().starts[0]!;
    earlierSchedule(f,'owner','automation_chat_starts',id);
    const timing={...daily,skip_dates:['2026-12-25']};
    const request={...f.request(timing).request,scope:{kind:'open' as const,source_id}};
    const input={request,start_id:id,start_revision:1,submission_id:'holidays',confirm_schedule:true as const};
    expect(()=>f.service.preview(input)).toThrow(/dates to skip/);
    const edit=f.service.refine({id,revision:1,time_zone:zone,field:'schedule',schedule:timing});
    expect(edit).toMatchObject({needs_schedule_review:true,timing});
    const service=f.boot().service;
    expect(()=>service.preview({...input,start_revision:2,confirm_schedule:undefined})).toThrow(/schedule/i);
    expect(service.preview({...input,start_revision:2})).toMatchObject({can_activate:true,request});
  });

  it('leaves pending manual repeats and one-off Chat checks usable across an upgrade',()=>{
    const f=fixture();
    f.db.exec("INSERT INTO chat_messages VALUES ('m','s','user'),('a','s','assistant')");
    f.service.fromAnswer('s','a',{scope:'selected',timing:once},[],[],'m');
    const onceRef=f.preview({...f.request(),start_id:f.service.status().starts[0]!.id});
    const manual=f.preview(f.request({kind:'daily',time:'08:30'},'manual'));
    for(const ref of [onceRef,manual]) earlierSchedule(f,'owner','automation_proposals',ref.id);
    const {service}=f.boot();
    for(const ref of [onceRef,manual]) expect(service.activate(ref)).toMatchObject({proposal_id:ref.id});
    expect(service.status().jobs).toHaveLength(2);
  });

  it('withdraws a pending review on deletion even after editing it', () => {
    const f = fixture();
    f.db.exec("INSERT INTO chat_messages VALUES ('m','s','user'),('a','s','assistant')");
    f.service.fromAnswer('s', 'a', { scope: 'selected' }, [], [], 'm');
    const first = f.preview({ ...f.request(), start_id: f.service.status().starts[0]!.id });
    const edit = f.preview({ ...f.request(once, 'further'), replaces: first });
    f.db.exec("DELETE FROM chat_messages WHERE message_id='m'");
    expect(f.service.status().reviews).toEqual([]);
    expect(() => f.service.activate(edit)).toThrow();
  });

  it('binds a schedule change to the live task answer and rechecks it when saving the new draft',()=>{
    const f=fixture(),s=f.service;
    f.db.exec(`INSERT INTO chat_messages VALUES ('a','s','assistant'),('b','s','assistant'),('c','s','assistant'),
      ('d','s','assistant'),('fixed','s','assistant')`);
    s.fromAnswer('s','a',{scope:'open',timing:once},[]);
    s.fromAnswer('s','fixed',{scope:'selected',timing:once},[]);
    expect(s.taskScheduleSource('s','fixed')).toBeNull();
    expect(s.taskScheduleSource('elsewhere','a')).toBeUndefined();
    const origin=s.status().starts.find(x=>x.message_id==='a')!;
    const draft=s.taskScheduleSource('s','a')!;
    const check=f.request();
    check.request.scope={kind:'open',source_id};
    const ref=f.preview({...check,start_id:origin.id});
    const reviewed=s.taskScheduleSource('s','a')!;
    expect(reviewed.version).not.toBe(draft.version);
    const timing={...once,time:'14:30'};
    const change=(version:string)=>({scope:'open' as const,timing,schedule_source:{answer:'a',version}});
    f.listTasks.mockClear();
    s.fromAnswer('s','b',change(draft.version),[]);
    expect(f.listTasks).not.toHaveBeenCalled();
    expect(s.status().starts.some(x=>x.message_id==='b')).toBe(false);
    s.fromAnswer('s','b',change(reviewed.version),[]);
    const saved=f.boot().service.status();
    expect(saved.starts.find(x=>x.message_id==='b')).toMatchObject({reply_to:'a',timing,scope:{kind:'open',source_id}});
    expect(saved.reviews).toMatchObject([ref]);
    expect(saved.jobs).toEqual([]);
    const changed=f.request({...once,time:'11:30'},'updated');
    changed.request.scope=check.request.scope;
    const newer=f.preview({...changed,replaces:ref});
    s.fromAnswer('s','c',change(reviewed.version),[]);
    const edited=s.taskScheduleSource('s','a')!;
    expect(edited.timing?.time).toBe('11:30');
    s.discard(newer);
    s.fromAnswer('s','d',change(edited.version),[]);
    expect(s.status().starts.map(x=>x.message_id).sort()).toEqual(['b','fixed']);
    expect(s.status().jobs).toEqual([]);
  });

  it('uses only the verified filter of an accessible unexpired result for a repeat',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('report','s','assistant'),('repeat','s','assistant')");
    const report=s.reportNow('due_week')!;
    s.fromAnswer('s','report',{scope:'due_week',report:'due_week',verified:report.revision!},[]);
    f.readTask.mockClear(); f.listTasks.mockClear();
    const source=s.taskScheduleSource('s','report');
    expect(source).toMatchObject({answer:'report',zone,scope:'due_week'});
    expect(source?.timing).toBeUndefined();
    expect(f.readTask).not.toHaveBeenCalled();
    expect(f.listTasks).not.toHaveBeenCalled();
    f.enable(false);
    s.fromAnswer('s','repeat',{scope:'due_week',timing:{kind:'weekly',weekday:4,time:'17:30'},
      schedule_source:{answer:'report',version:source!.version}},[]);
    expect(f.listTasks).not.toHaveBeenCalled();
    f.enable(true);
    expect(s.status().starts.map(x=>x.message_id)).toEqual(['report']);
    f.lock(true);
    expect(s.taskScheduleSource('s','report')).toBeUndefined();
    f.lock(false);
    f.at(start+86_400_000);
    expect(s.taskScheduleSource('s','report')).toBeUndefined();
  });

  it('replaces only an explicitly chosen draft in the same conversation and binds the new approval to its answer', async () => {
    const f = fixture();
    const {db, service} = f;
    db.exec(`INSERT INTO chat_messages VALUES ('one','chat','assistant'),('two','chat','assistant'),
      ('other','elsewhere','assistant'),('old','chat','assistant'),('result','chat','assistant')`);
    const startFor = (id:string) => service.status().starts.find(s=>s.message_id===id)!.id;
    for (const answer of ['old','one','two','other']) {
      await service.fromAnswer(answer==='other'?'elsewhere':'chat',answer,{scope:'open',timing:once},[]);
    }
    const report=service.reportNow('open');
    await service.fromAnswer('chat','result',{scope:'open',report:'open',verified:report.revision!},[]);
    const input = (id:string):AutomationPreviewInput => ({
      ...f.request(once,id), start_id:startFor(id),request:{...f.request().request,scope:{kind:'open',source_id}},
    });
    const first = input('one');
    const old = startFor('old');
    expect(()=>service.preview({...first,previous_chat:{start_id:startFor('other')}})).toThrow();
    expect(()=>service.preview({...first,previous_chat:{start_id:startFor('result')}})).toThrow();
    expect(()=>service.preview({...first,previous_chat:{start_id:startFor('one')}})).toThrow();
    const ref = f.preview({...first,previous_chat:{start_id:old}});
    expect(service.status().starts.map(s=>s.id)).not.toContain(old);
    expect(()=>service.preview({...input('other'),previous_chat:{review:ref}})).toThrow();
    const next=input('two');
    next.previous_chat={review:ref};
    next.request.timing={kind:'weekly',weekday:4,time:'10:30'};
    expect(()=>service.preview({...next,previous_chat:{review:{...ref,revision:9}}})).toThrow();
    expect(service.status().reviews).toMatchObject([ref]);
    expect(()=>readPreview({...next,replaces:ref})).toThrow();
    const replacement=f.preview(next);
    expect(service.preview(next)).toMatchObject({...replacement,previous:{timing:once,different_list:false,zone},
      session_id:'chat',message_id:'two'});
    expect(()=>service.preview({...next,previous_chat:{start_id:old}})).toThrow();
    expect(service.status().jobs).toHaveLength(0);
    const after=f.boot().service;
    expect(()=>after.activate(ref)).toThrow();
    const receipt=after.activate(replacement);
    expect(after.activate(replacement)).toEqual(receipt);
    expect(after.status().jobs).toMatchObject([{message_id:'two',request:next.request}]);
    expect(after.status().starts.map(s=>s.message_id).sort()).toEqual(['other','result']);
  });

  it('shows a matching private result from last calendar week and excludes other lists and this week', () => {
    const f=fixture();
    const {service}=f;
    const open=f.request({kind:'weekly',weekday:5,time:'09:00'},'friday');
    open.request.scope={kind:'open',source_id};
    service.activate(f.preview(open));
    f.at(friday);
    service.tick(()=>false);
    const later=f.request({kind:'once',date:'2026-12-19',time:'09:00'},'other');
    later.request.scope={kind:'selected',ids:[f.rows[0]!.id]};
    service.activate(f.preview(later));
    f.at(friday+86_400_000);
    service.tick(()=>false);
    const current=()=>({...open,request:{...open.request,timing:{kind:'daily' as const,time:'10:00'}}});
    expect(service.history(f.preview({...current(),submission_id:'no-history'})).last_week).toBeUndefined();
    f.at(friday+3*86_400_000);
    const review=f.preview({...current(),submission_id:'following-week'});
    const before=service.status();
    const sample=service.history(review);
    expect(sample.last_week?.at).toBe(friday);
    expect(sample.last_week?.tasks.map(t=>t.title).sort()).toEqual(f.rows.map(t=>t.title).sort());
    expect(service.status()).toEqual(before);
    f.revoke();
    expect(()=>service.history(review)).toThrow();
  });

  it('estimates matching past checks without advancing a cursor, activating or changing the review', () => {
    const f = fixture();
    const input = f.request({ kind: 'daily', time: '09:00', through: '2026-12-18' });
    input.request.scope = { kind: 'open', source_id };
    f.service.activate(f.preview(input));
    f.at(friday - 2 * 86_400_000);
    f.service.tick(() => false);
    for (const row of f.rows) f.work.writeTask({ ...row, done: true }, friday - 86_400_000);
    f.at(friday - 86_400_000);
    f.service.tick(() => false);
    f.enable(false);
    f.at(friday);
    f.service.tick(() => false);
    f.enable(true);
    const review = f.preview({ ...input, submission_id: 'again', request: { ...input.request, timing: { kind: 'daily', time: '08:00' } } });
    const before = f.db.prepare('SELECT total_changes()').pluck().get();
    expect(f.service.history(review)).toMatchObject({ eligible: 1, excluded: 1, unknown: 1 });
    expect(f.db.prepare('SELECT total_changes()').pluck().get()).toBe(before);
  });

  it('withholds reuse if a selected task changed between the read and the saved answer',()=>{
    const {db,work,rows,service}=fixture();
    db.exec("INSERT INTO chat_messages VALUES ('before','session','assistant'),('after','session','assistant')");
    const results=rows.map(row=>({tool_name:'work.read',result:{ok:true,result:{
      found:true,plan:{fresh:true},source_freshness:{source_id,state:'local'},
      entity:{id:qualifyWorkEntityId({kind:'task',source_id,local_id:row.id}),source_id,kind:'task',title:row.title,done:row.done},
    }}}));
    service.fromAnswer('session','before',undefined,results);
    work.writeTask({...rows[0]!,done:!rows[0]!.done},start+1);
    service.fromAnswer('session','after',undefined,results);
    expect(service.status().starts).toMatchObject([{kind:'result',message_id:'before'}]);
  });

  it('brings a single verified answer and an owner selection to the same review and forgets withdrawn evidence', () => {
    const f = fixture();
    const { db, service, rows } = f;
    db.exec("INSERT INTO chat_messages VALUES ('answer','session','assistant'),('another','session','assistant')");
    const entities = rows.map(row => ({ kind: 'task', source_id, id: qualifyWorkEntityId({
      kind: 'task', source_id, local_id: row.id,
    }) }));
    const results = [{ tool_name: 'work.search', result: { ok: true, result: { entities, total: 3 } } }];
    service.fromAnswer('session', 'answer', undefined, results);
    service.fromAnswer('session', 'another', undefined, results);
    db.exec("DELETE FROM chat_messages WHERE message_id='another'");
    const { starts } = service.status();
    expect(starts).toMatchObject([{ kind: 'result', message_id: 'answer', scope: f.request().request.scope }]);
    const start_id = starts[0]!.id;
    const changed = f.request();
    changed.request.scope = { kind: 'open', source_id };
    expect(() => service.preview({ ...changed, start_id })).toThrow();
    f.work.writeTask({ ...rows[0]!, done: true }, start + 1);
    const reused = service.preview({ ...f.request(), start_id }) as AutomationReview;
    const direct = service.preview(f.request(once, 'other')) as AutomationReview;
    expect(reused.proof.tasks[0]?.status).toBe('done');
    expect(reused.proof).toEqual(direct.proof);
    expect(reused).toMatchObject({ session_id:'session', message_id:'answer' });
    expect(service.status().jobs).toEqual([]);
    expect(service.status().starts).toEqual([]);
    service.discard(reused);
    expect(() => service.activate(reused)).toThrow();
  });

  it('requires an explicit choice and an intact answer before replacing fixed rows with a fresh query', async () => {
    const { db, service, rows, work, request } = fixture();
    db.exec("INSERT INTO chat_messages VALUES ('first','s','assistant'),('second','s','assistant'),('ask','s','assistant')");
    const entities = rows.map(r => ({kind:'task',source_id,id:qualifyWorkEntityId({kind:'task',source_id,local_id:r.id})}));
    const calls = [{tool_name:'work.search',result:{ok:true,result:{entities,total:entities.length}}}];
    await service.fromAnswer('s','first',undefined,calls);
    await service.fromAnswer('s','second',undefined,calls);
    await service.fromAnswer('s','ask',{scope:'selected'},calls);
    const startId = (id:string) => service.status().starts.find(s => s.message_id === id)!.id;
    const query = request();
    query.request.scope = {kind:'open',source_id};
    const first = startId('first');
    const input = {...query,start_id:first,fresh_from_result:true as const};
    expect(() => service.preview({...query,start_id:first})).toThrow();
    expect(() => service.preview({...input,start_id:startId('ask')})).toThrow();
    expect(() => service.preview({...input,start_id:undefined})).toThrow();
    work.writeTask({source_id,title:'New task'},start+1);
    const review = service.preview(input) as AutomationReview;
    expect(review.message_id).toBe('first');
    expect(review.proof.tasks.map(t=>t.title)).toContain('New task');
    expect(service.preview(input)).toEqual(review);
    expect(() => service.preview({...query,start_id:first})).toThrow();
    const second = startId('second');
    work.deleteTask(rows[0]!.id,{tombstone:true,now:start+2});
    expect(() => service.preview({...input,start_id:second,submission_id:'second'})).toThrow();
    expect(service.status().jobs).toEqual([]);
  });

  it('rolls back an interrupted activation and commits one receipt when the owner retries after restart',()=>{
    const f=fixture(),ref=f.preview();
    // Abort between inserting the job and retiring the review.
    f.db.exec(`CREATE TEMP TRIGGER interrupt_activation BEFORE UPDATE OF state ON automation_proposals
      WHEN NEW.state='activated' BEGIN SELECT RAISE(ABORT,'interrupted activation'); END`);
    expect(()=>f.service.activate(ref)).toThrow('interrupted activation');
    f.db.close();
    const recovered=f.boot();
    expect(recovered.service.status()).toMatchObject({jobs:[],reviews:[ref]});
    const receipt=recovered.service.activate(ref);
    const retry=f.boot().service;
    expect(retry.activate(ref)).toEqual(receipt);
    expect(retry.status()).toMatchObject({jobs:[{receipt}],reviews:[]});
  });

  it('finishes other due checks after an interrupted write and recovers the missing result exactly once',()=>{
    const f=fixture();
    const a=f.service.activate(f.preview());
    const b=f.service.activate(f.preview(f.request({...once,time:'09:01'},'later')));
    f.at(friday+60_000);
    // The first result was written but its job could not be advanced.
    f.db.exec(`CREATE TEMP TRIGGER interrupt_first BEFORE UPDATE ON automation_private_jobs
      WHEN OLD.next_at=${friday} BEGIN SELECT RAISE(ABORT,'first job interrupted'); END`);
    expect(()=>f.service.tick(()=>false)).toThrow('first job interrupted');
    const results=()=>f.db.prepare('SELECT job_id FROM automation_private_results ORDER BY due_at').pluck().all();
    expect(results()).toEqual([b.job_id]);
    expect(f.service.status().jobs.find(j=>j.id===a.job_id)).toMatchObject({status:'active',next_at:friday});
    f.db.close();
    const again=f.boot();
    again.service.tick(()=>false);
    f.boot().service.tick(()=>false);
    expect(again.db.prepare('SELECT job_id FROM automation_private_results ORDER BY due_at').pluck().all()).toEqual([a.job_id,b.job_id]);
    expect(again.service.status().jobs.every(j=>j.status==='ended')).toBe(true);
  });

  it.each(['disabled','zone'] as const)('holds a due repeat while %s changed and waits for explicit resume after restart',reason=>{
    const f=fixture();
    const input=f.request({kind:'daily',time:'11:00'});
    input.request.scope={kind:'open',source_id};
    const {first_at}=f.service.activate(f.preview(input));
    if (reason==='disabled') f.enable(false);
    else f.changeZone('Asia/Tokyo');
    f.at(first_at);
    const after=f.boot();
    after.service.tick(()=>false);
    expect(after.listTasks).not.toHaveBeenCalled();
    const held=after.service.status().jobs[0]!;
    expect(held).toMatchObject({status:'held',last:{tasks:[],issue:expect.any(String)}});
    const resume={id:held.id,revision:held.revision,action:'resume' as const};
    expect(()=>after.service.control(resume)).toThrow();
    f.enable(true);f.changeZone(zone);
    f.at(first_at+24*3600000);
    const restored=f.boot();
    restored.service.tick(()=>false);
    expect(restored.listTasks).not.toHaveBeenCalled();
    const active=restored.service.control(resume);
    expect(active.next_at).toBe(first_at+48*3600000);
    restored.service.control({id:active.id,revision:active.revision,action:'stop'});
    f.at(active.next_at!);
    const stopped=f.boot();
    stopped.service.tick(()=>false);
    expect(stopped.listTasks).not.toHaveBeenCalled();
    expect(stopped.service.status().jobs[0]?.status).toBe('stopped');
  });

  it('pins all three identities, commits one receipt across connections and recovers one exact result after restart', () => {
    const f = fixture();
    const ref = f.preview();
    expect(f.service.status().jobs).toEqual([]);
    expect(f.preview()).toEqual(ref);
    const other = f.boot();
    const receipt = f.service.activate(ref);
    expect(receipt.first_at).toBe(friday);
    expect(other.service.activate(ref)).toEqual(receipt);
    expect(other.service.preview(f.request(once, 'different'))).toMatchObject({ status: 'existing', job: { receipt } });
    f.at(start + 24 * 3600000);
    f.work.writeTask({ ...f.rows[0]!, done: true }, start + 24 * 3600000);
    f.work.deleteTask(f.rows[2]!.id, { tombstone: true, now: start + 24 * 3600000 });
    const added = f.work.writeTask({ source_id, title: 'Fourth' }, start + 24 * 3600000);
    f.db.close();
    other.db.close();
    const recovered = f.boot();
    f.at(friday);
    f.lock(true);
    recovered.service.tick(() => false);
    expect(() => recovered.service.status()).toThrow();
    f.lock(false);
    recovered.service.tick(() => true);
    expect(recovered.service.status().jobs[0]?.status).toBe('active');
    recovered.service.tick(() => false);
    recovered.service.tick(() => false);
    expect(recovered.service.activate(ref)).toEqual(receipt);
    expect(recovered.readTask.mock.calls.map(call => call[0])).toEqual(f.rows.map(r => r.id));
    expect(recovered.readTask).not.toHaveBeenCalledWith(added.id);
    expect(recovered.listTasks).not.toHaveBeenCalled();
    expect(recovered.service.status()).toMatchObject({ reviews: [], jobs: [{
      receipt, status: 'ended', last: { issue: expect.any(String), due_at: friday, checked_at: friday,
        tasks: [{ title: 'Send the quote', status: 'done' }, { title: 'Order samples', status: 'open' },
          { title: 'Task 3', status: 'unknown' }] },
    }] });
    const results = recovered.db.prepare('SELECT payload FROM automation_private_results').pluck().all();
    expect(results).toHaveLength(1);
    expect(results[0]).not.toContain('quote');
    expect(recovered.service.status().jobs[0]?.next_at).toBeUndefined();
  });

  it('hides old selections, titles and results after revocation and still lets the owner stop', () => {
    const f = fixture();
    const check = f.preview(f.request({kind:'daily',time:'09:00'}));
    f.service.activate(check);
    f.at(start + 86_400_000);
    f.service.tick(()=>false);
    f.preview(f.request(once,'pending'));
    expect(f.service.status().jobs[0]?.last?.tasks).toHaveLength(3);
    f.revoke();
    const state = f.service.status();
    expect(state.reviews).toHaveLength(0);
    expect(JSON.stringify(state)).not.toContain('Send the quote');
    expect(JSON.stringify(state)).not.toContain(f.rows[0]!.id);
    const job = state.jobs[0]!;
    expect(job.restricted).toBe(true);
    expect(f.service.control({id:job.id,revision:job.revision,action:'stop'})).toMatchObject({
      restricted:true,status:'stopped',titles:[],last:{tasks:[]},
    });
  });

  it('does not accept a stale proposal, restored text, a changed request on retry or changed evidence', () => {
    const f = fixture();
    const first = f.preview();
    expect(() => f.service.preview(f.request({ kind: 'daily', time: '09:00' }))).toThrow();
    const second = f.preview({ ...f.request({ kind: 'daily', time: '09:00' }, 'b'), replaces: first });
    const third = f.preview({ ...f.request(once, 'c'), replaces: second });
    expect(() => f.service.activate(first)).toThrow();
    expect(() => f.service.activate(second)).toThrow();
    f.work.writeTask({ ...f.rows[0]!, done: true }, start + 1);
    expect(() => f.service.activate(third)).toThrow();
    const fresh = f.preview(f.request(once, 'd'));
    f.enable(false);
    expect(() => f.service.activate(fresh)).toThrow();
    f.enable(true);
    f.at(start + 86_400_000);
    expect(() => f.service.activate(fresh)).toThrow();
    expect(f.service.status()).toMatchObject({ jobs: [], reviews: [] });
  });

  it('keeps a bounded daily check closed and ends after the inclusive last day', () => {
    const f = fixture();
    const ref = f.preview(f.request({ kind: 'daily', time: '09:00', through: '2026-12-18' }));
    const receipt = f.service.activate(ref);
    expect(receipt.first_at).toBe(friday - 2 * 86_400_000);
    for (const d of [2, 1, 0, -1]) {
      f.at(friday - d * 86_400_000);
      f.service.tick(() => false);
    }
    expect(f.service.status().jobs[0]).toMatchObject({ status: 'ended', last: { due_at: friday } });
    expect(f.db.prepare('SELECT count(*) FROM automation_private_results').pluck().get()).toBe(3);
  });

  it('refreshes tasks due this week every morning across Monday and stops after the last morning', () => {
    const f=fixture();
    const input=f.request({kind:'daily',time:'08:00',through:'2026-12-22'});
    input.request.scope={kind:'due_week',source_id};
    const ref=f.preview(input);
    const morning=(day:number)=>Date.parse('2026-12-'+day+'T08:00-08:00');
    expect(f.service.activate(ref).first_at).toBe(morning(16));
    const next=f.work.writeTask({source_id,title:'Next week',due_at:morning(23)},start+1);
    for(let day=16;day<=23;day++) {
      f.at(morning(day));
      f.service.tick(()=>false);
      const job=f.service.status().jobs[0]!;
      expect(job.last?.due_at).toBe(morning(Math.min(day,22)));
      expect(job.last?.tasks.map(t=>t.title).sort()).toEqual(day<21 ? f.rows.map(r=>r.title).sort() : [next.title]);
      if(day>=22) expect(job.status).toBe('ended');
    }
    expect(f.db.prepare('SELECT count(*) FROM automation_private_results').pluck().get()).toBe(7);
  });

  it('checks a fresh Monday to Sunday selection at each run, respects pause and resumes without backfill', () => {
    const f = fixture();
    const input = f.request({ kind: 'weekly', weekday: 1, time: '09:00' });
    input.request.scope = { kind: 'due_week', source_id };
    const ref = f.preview(input);
    const firstMonday = Date.parse('2026-12-21T09:00-08:00');
    expect(f.service.activate(ref).first_at).toBe(firstMonday);
    const newer = f.work.writeTask({ source_id, title: 'New due item', due_at: Date.parse('2026-12-27T23:59-08:00') }, start);
    f.work.writeTask({ ...f.rows[0]!, due_at: firstMonday, done: true }, start + 1);
    f.work.writeTask({ source_id, title: 'Later', due_at: Date.parse('2026-12-28T00:00-08:00') }, start);
    f.at(firstMonday);
    f.service.tick(() => false);
    const job = f.service.status().jobs[0]!;
    expect(job.last?.tasks.map(t => t.title)).toEqual([newer.title]);
    const paused = f.service.control({ id: job.id, revision: job.revision, action: 'pause' });
    f.at(firstMonday + 8 * 86_400_000);
    f.service.tick(() => false);
    const resumed = f.service.control({ id: paused.id, revision: paused.revision, action: 'resume' });
    expect(resumed.next_at).toBe(firstMonday + 14 * 86_400_000);
    expect(f.db.prepare('SELECT count(*) FROM automation_private_results').pluck().get()).toBe(1);
    const stopped = f.service.control({ id: job.id, revision: resumed.revision, action: 'stop' });
    expect(() => f.service.control({ id: job.id, revision: stopped.revision, action: 'resume' })).toThrow();
  });

  it('rejects ambiguous, invalid or broadened choices and skips a missing recurring local minute', () => {
    const f = fixture();
    const p = f.request();
    expect(() => readPreview({ ...p, request: { ...p.request, send: true } })).toThrow();
    expect(() => readPreview(f.request({ ...once, date: '2027-02-29' }))).toThrow();
    expect(() => readPreview({ ...p, request: { ...p.request, scope: { ...p.request.scope, source_id } } })).toThrow();
    const one = (date: string, time: string) => nextCheck({ kind: 'once', date, time }, zone, start);
    expect(one('2027-03-14', '02:30')).toBeNull();
    expect(one('2027-11-07', '01:30')).toBeNull();
    expect(nextCheck({ kind: 'daily', time: '02:30' }, zone, Date.parse('2027-03-13T11:00Z')))
      .toBe(Date.parse('2027-03-15T09:30Z'));
    expect(nextCheck({ kind: 'daily', time: '01:30' }, zone, Date.parse('2027-11-07T08:30Z')))
      .toBe(Date.parse('2027-11-08T09:30Z'));
  });
});

describe('Guided creation in Chat',()=>{
  it('labels only the picked meeting from its opening read and keeps the event binding title-free',()=>{
    const {db,work}=fixture();
    const key=randomBytes(32);
    const open=()=>createAutomationRequests({db,work,workspace:'meeting',owner:()=>{},key:()=>key,
      zone:()=>zone,now:()=>start,mayRead:()=>true,allow:()=>true,monitors:{work,allowed:()=>true}});
    const service=open();
    const event={slug:'mine',record_id:'first'};
    const row={collection_slug:event.slug,record_id:event.record_id,hot_fields:{summary:'Design review'}};
    const read={tool_name:'calendar.search',args:event,result:{ok:true,result:{matches:[row]}}};
    const hidden={...read,result:{ok:true,result:{matches:[{...row,private:true}]}}};
    const note={scope:'meeting',minutes:20} as const;
    for (const [id,proposal,results] of [
      ['picked',note,[read]], ['private',note,[hidden,read]], ['blocked',{scope:'protection'},[read]],
      ['different',note,[{...read,args:{...event,slug:'other'}}]],
    ] as const) {
      db.prepare('INSERT INTO chat_messages VALUES (?,?,?)').run(id,'here','assistant');
      service.fromAnswer('here',id,proposal,results,[],undefined,[{...event,title:'Old title'}]);
    }
    const saved=open().status().starts;
    expect(saved).toHaveLength(4);
    for (const draft of saved) {
      expect(draft.titles).toEqual(draft.message_id==='picked'?['Design review']:[]);
      expect(draft.monitor?.event).toEqual(event);
    }
  });

  const meetingDraft=()=>{
    const {db,work}=fixture();
    const key=randomBytes(32);
    let preview=true, allowed=true, title='Planning';
    const open=()=>createAutomationRequests({db,work,workspace:'meeting',owner:()=>{},key:()=>key,
      zone:()=>zone,now:()=>start,mayRead:()=>true,allow:k=>k!=='preview'||preview,monitors:{work,
        allowed:k=>allowed && k==='meeting',meeting:({slug,record_id})=>({
          identity:slug+'/'+record_id,title,start:start+60_000,end:start+120_000,cancelled:record_id==='cancelled',
          ...(record_id!=='empty' && {note:{key:slug,title:'Agenda',body:'- [ ] Follow up on '+slug}}),
        })}});
    db.exec("INSERT INTO chat_messages VALUES ('answer','here','assistant'),('request','here','user')");
    const event={slug:'work',record_id:'same'}, other={slug:'home',record_id:'same'};
    const service=open();
    service.fromAnswer('here','answer',{scope:'meeting',minutes:0},[],[],'request',[event]);
    const draft=service.status().starts[0]!;
    const review={action:'review',start_id:draft.id,time_zone:zone,selection:{kind:'meeting',event,minutes:0}} as const;
    const change={...review,action:'change_meeting',start_revision:1,selection:{...review.selection,event:other}} as const;
    return {db,open,service,draft,review,change,rename:(value:string)=>{title=value;},
      preview:(value:boolean)=>{preview=value;},access:(value:boolean)=>{allowed=value;}};
  };

  it('changes one pending occurrence, invalidates the old approval and rehearses only the newly selected notes',async()=>{
    const f=meetingDraft(), {service,review,change}=f;
    const {id,revision}=service.monitor(review);
    const old={id,revision};
    expect(()=>service.monitor(change)).toThrow(/changed/);
    const updated=service.monitor({...change,replaces:old});
    const next={id,revision:revision+1};
    expect(updated).toMatchObject({...next,state:'review',next_at:start+120_000,notices:[]});
    const reopened=f.open();
    expect(reopened.status().starts).toMatchObject([{id:f.draft.id,revision:2,monitor:change.selection,titles:['Planning']}]);
    expect(reopened.meetingDelay('here','answer',review.selection.event)).toBeUndefined();
    expect(reopened.meetingDelay('here','answer',change.selection.event)).toBe(0);
    expect(()=>reopened.monitor({action:'activate',...old})).toThrow(/changed/);
    expect(()=>reopened.monitor(review)).toThrow(/changed/);
    expect(()=>reopened.monitor({...change,selection:review.selection,replaces:next})).toThrow(/changed/);
    const client={ws:null,realm:'test',instance_id:'phone',client_kind:'webclient' as const,display_name:'Phone',
      connected_at:start,client_token_id:'paired'};
    await expect(reopened.rehearse({kind:'monitor',review:next},client)).resolves.toMatchObject({items:['Follow up on home']});
    f.rename('A different meeting');
    expect(()=>reopened.monitor({action:'activate',...next})).toThrow(/changed/);
    const fresh=reopened.monitor({action:'refresh',...next});
    expect(reopened.monitor({action:'activate',id,revision:fresh.revision})).toMatchObject({state:'active',title:'A different meeting'});
    expect(()=>reopened.monitor({...change,selection:review.selection,start_revision:2})).toThrow(/changed/);
    expect(reopened.status().monitors?.entries).toMatchObject([{id,state:'active'}]);
  });

  it('keeps the original draft on unavailable, occupied or unverified replacements and never changes it via ordinary review',()=>{
    const f=meetingDraft(),{change,review,service}=f;
    const replace=(record_id:string)=>service.monitor({...change,selection:{...change.selection,event:{slug:'home',record_id}}});
    expect(()=>service.monitor({...review,selection:change.selection})).toThrow(/changed/);
    expect(()=>service.monitor({...change,selection:review.selection})).toThrow(/changed/);
    expect(()=>service.monitor({...change,time_zone:'UTC'})).toThrow(/changed/);
    expect(()=>replace('empty')).toThrow(/notes/);
    expect(()=>replace('cancelled')).toThrow(/confirmed/);
    f.preview(false);
    expect(()=>service.monitor(change)).toThrow();
    f.preview(true);
    f.access(false);
    expect(()=>service.monitor(change)).toThrow(/permissions/);
    f.access(true);
    const occupied=service.monitor({action:'review',selection:change.selection,time_zone:zone});
    expect(()=>service.monitor(change)).toThrow(/already uses/);
    expect(service.status().starts).toEqual([f.draft]);
    expect(service.status().monitors?.entries).toMatchObject([{id:occupied.id,state:'review'}]);
    const {id,revision}=service.monitor(review);
    expect(()=>service.monitor({...change,replaces:{id,revision}})).toThrow(/already uses/);
    expect(service.monitor({action:'activate',id,revision})).toMatchObject({state:'active'});
  });

  it('persists neither choice nor review on a failed save and keeps the original request deletion link',()=>{
    const {db,open,service,draft,change}=meetingDraft();
    db.exec("CREATE TRIGGER fail_review BEFORE INSERT ON automation_monitors BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    expect(()=>service.monitor(change)).toThrow(/disk full/);
    expect(open().status()).toMatchObject({starts:[draft],monitors:{entries:[]}});
    db.exec('DROP TRIGGER fail_review');
    const {id,revision}=service.monitor(change);
    db.exec("DELETE FROM chat_messages WHERE message_id='request'");
    expect(open().status()).toMatchObject({starts:[],monitors:{entries:[]}});
    expect(()=>service.monitor({action:'activate',id,revision})).toThrow(/expired|removed/);
  });

  it('takes a delay only from an unexpired review of the selected meeting in this conversation',()=>{
    const {db,work}=fixture();
    let at=start,allowed=true;
    const key=randomBytes(32);
    const service=createAutomationRequests({db,work,workspace:'meeting',owner:()=>{},key:()=>key,
      zone:()=>zone,now:()=>at,mayRead:()=>true,allow:()=>true,monitors:{work,allowed:k=>allowed && k==='meeting'}});
    db.exec("INSERT INTO chat_messages VALUES ('answer','here','assistant'),('request','here','user')");
    const event={slug:'mine',record_id:'first'};
    service.fromAnswer('here','answer',{scope:'meeting',minutes:0},[],[],'request',[event]);
    const delay=()=>service.meetingDelay('here','answer',event);
    expect(delay()).toBe(0);
    expect(service.meetingDelay('elsewhere','answer',event)).toBeUndefined();
    expect(service.meetingDelay('here','request',event)).toBeUndefined();
    expect(service.meetingDelay('here','answer',{...event,slug:'other'})).toBeUndefined();
    expect(service.meetingDelay('here','answer',{...event,record_id:'second'})).toBeUndefined();
    allowed=false;
    expect(delay()).toBeUndefined();
    allowed=true;
    at+=86_400_000;
    expect(delay()).toBeUndefined();
  });

  it('cannot change a draft from a webclient that lost its pairing even with the current revision',async()=>{
    const f=fixture(undefined,client=>{requirePreapprovalOwner(client,{get:()=>null},'owner');});
    f.db.exec("INSERT INTO chat_messages VALUES ('pending','s','assistant')");
    f.service.fromAnswer('s','pending',{scope:'open',incomplete:{kind:'weekly',weekday:5}},[]);
    const original=f.service.status().starts[0]!;
    const rpc=makeAutomationRequestHandlers(f.service)!.handlers;
    await expect(rpc['ai_automation.request.refine']({
      id:original.id,revision:original.revision!,time_zone:zone,
      field:'schedule',schedule:{kind:'weekly',weekday:5,time:'09:00'},
    },{ws:null,realm:'test',instance_id:'phone',client_kind:'webclient',
      display_name:'Phone',connected_at:start,client_token_id:'removed'}))
      .rejects.toMatchObject({code:'preapproval_invalid_proof'});
    await expect(rpc['ai_automation.request.monitor']({action:'change_meeting',start_id:original.id,start_revision:1,
      time_zone:zone,selection:{kind:'meeting',event:{slug:'mine',record_id:'other'},minutes:5}},
      {ws:null,realm:'test',instance_id:'phone',client_kind:'webclient',display_name:'Phone',
       connected_at:start,client_token_id:'removed'})).rejects.toMatchObject({code:'preapproval_invalid_proof'});
    await expect(rpc['ai_automation.request.rehearse']({kind:'monitor',review:{id:'pending',revision:1}},
      {ws:null,realm:'test',instance_id:'phone',client_kind:'webclient',display_name:'Phone',
       connected_at:start,client_token_id:'removed'})).rejects.toMatchObject({code:'preapproval_invalid_proof'});
    expect(f.service.status()).toMatchObject({starts:[original],reviews:[],jobs:[]});
  });


  it('only gives a matching live result to a repeat question and checks access again',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('result','s','assistant'),('draft','s','assistant')");
    const entities=f.rows.map(t=>({kind:'task',source_id,id:qualifyWorkEntityId({kind:'task',source_id,local_id:t.id})}));
    s.fromAnswer('s','result',undefined,[{tool_name:'work.search',result:{ok:true,result:{entities,total:3}}}]);
    s.fromAnswer('s','draft',{scope:'open',timing:once},[]);
    expect(s.quotedReport('s','result')).toBe('selected');
    expect(s.quotedReport('other','result')).toBeUndefined();
    expect(s.quotedReport('s','draft')).toBeUndefined();
    expect(s.quotedTask('s','result')).toBeUndefined();
    expect(s.pendingTaskScope('s','result')).toBeUndefined();
    expect(s.taskChangeNotice('s','result')).toMatch(/didn’t schedule.*Do this regularly/);
    expect(s.taskChangeNotice('other','result')).toBeUndefined();
    f.lock(true);
    expect(s.quotedReport('s','result')).toBeUndefined();
    f.lock(false);
    f.revoke();
    expect(s.quotedReport('s','result')).toBeUndefined();
    expect(s.status()).toMatchObject({jobs:[],reviews:[]});
  });

  it('does not save a request without a list choice or a timing choice',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('empty','s','assistant')");
    s.fromAnswer('s','empty',{scope:'ask'},[]);
    expect(s.status().starts).toHaveLength(0);
    expect(s.quotedTask('s','empty')).toBeUndefined();
  });

  it('gives Chat only the live quoted choices and waits for the owner before combining a reply',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('one','s','assistant'),('two','s','assistant')");
    const incomplete={kind:'weekly',weekday:5,through:'2026-12-31'} as const;
    s.fromAnswer('s','one',{scope:'open',incomplete},[]);
    const original=s.status().starts[0]!;
    expect(s.quotedTask('other','one')).toBeUndefined();
    expect(s.quotedTask('s','one')).toEqual({zone,scope:'open',timing:incomplete});
    f.lock(true);
    expect(s.quotedTask('s','one')).toBeUndefined();
    f.lock(false);
    s.fromAnswer('s','two',{scope:'ask',incomplete:{time:'14:25'}},[],undefined,undefined,undefined,'one');
    const state=s.status();
    expect(state.jobs).toHaveLength(0);
    expect(state.starts).toContainEqual(original);
    const correction=state.starts.find(r=>r.message_id==='two')!;
    expect(correction.scope).toBeUndefined();
    const combined=s.refine({id:correction.id,time_zone:zone,field:'combine',revision:1,previous:{start_id:original.id,revision:1}});
    expect(combined).toMatchObject({scope:{kind:'open'},timing:{...incomplete,time:'14:25'}});
    expect(s.quotedTask('s','one')).toBeUndefined();
    f.at(start+86_400_001);
    expect(s.quotedTask('s','two')).toBeUndefined();
  });

  it('reads a failed edit’s notice from the current review, without revealing tasks or reviving an old approval',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('one','s','assistant')");
    s.fromAnswer('s','one',{scope:'open',timing:once},[]);
    const [draft]=s.status().starts;
    const notice=()=>s.taskChangeNotice('s','one');
    expect(notice()).toMatch(/earlier draft.*09:00/);
    const input=f.request();
    input.request.scope={kind:'open',source_id};
    const review=f.preview({...input,start_id:draft!.id});
    const edited=f.preview({...f.request({...once,time:'13:45'},'edit'),replaces:review});
    f.readTask.mockClear();
    f.listTasks.mockClear();
    const text=f.boot().service.taskChangeNotice('s','one');
    expect(text).toMatch(/earlier review.*2026-12-18.*13:45.*America\/Los_Angeles/);
    expect(text).not.toMatch(/09:00|Send the quote/);
    expect(s.taskChangeNotice('other','one')).toBeUndefined();
    f.lock(true);
    expect(notice()).toBeUndefined();
    f.lock(false);
    expect(f.readTask).not.toHaveBeenCalled();
    expect(f.listTasks).not.toHaveBeenCalled();
    expect(()=>s.activate(review)).toThrow(/changed or expired/);
    s.discard(edited);
    expect(notice()).toBeUndefined();
    expect(s.status().jobs).toEqual([]);
  });

  it('explains only the pending task filter on that answer, including edits, without reading any tasks',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('one','s','assistant'),('other','s','assistant')");
    s.fromAnswer('s','one',{scope:'open',timing:once},[]);
    s.fromAnswer('s','other',{scope:'due_week',timing:once},[]);
    const draft=s.status().starts.find(a=>a.message_id==='one')!;
    const scope=()=>s.pendingTaskScope('s','one');
    expect(s.pendingTaskScope('s','one',{kind:'unchanged',timing:once})).toBe('open');
    expect(s.pendingTaskScope('s','one',{kind:'unchanged',timing:{...once,date:'2026-12-17'}})).toBeUndefined();
    expect(scope()).toBe('open');
    expect(s.pendingTaskScope('other','one')).toBeUndefined();
    const input=f.request();
    input.request.scope={kind:'open',source_id};
    const original=f.preview({...input,start_id:draft.id});
    expect(scope()).toBe('open');
    const edit=f.preview({...f.request(once,'edited'),replaces:original});
    f.readTask.mockClear();
    f.listTasks.mockClear();
    expect(scope()).toBe('selected');
    expect(f.boot().service.pendingTaskScope('s','one',{kind:'unchanged',timing:once})).toBe('selected');
    expect(s.pendingTaskScope('s','one',{kind:'unchanged',timing:{...once,time:'17:15'}})).toBeUndefined();
    expect(s.pendingTaskScope('other','one')).toBeUndefined();
    expect(s.pendingTaskScope('s','other')).toBe('due_week');
    f.lock(true);
    expect(scope()).toBeUndefined();
    f.lock(false);
    f.enable(false);
    expect(scope()).toBeUndefined();
    f.enable(true);
    expect(f.readTask).not.toHaveBeenCalled();
    expect(f.listTasks).not.toHaveBeenCalled();
    s.discard(edit);
    expect(scope()).toBeUndefined();
    f.at(start+86_400_001);
    expect(s.pendingTaskScope('s','other')).toBeUndefined();
  });

  it('checks the day and limits of the current review before carrying its filter into an hour edit',()=>{
    const f=fixture(),s=f.service;
    const weekly={kind:'weekly',weekday:2,time:'09:00'} as const;
    f.db.exec("INSERT INTO chat_messages VALUES ('one','s','assistant'),('two','s','assistant')");
    s.fromAnswer('s','one',{scope:'open',timing:weekly},[]);
    s.fromAnswer('s','two',{scope:'open',timing:{...weekly,skip_dates:['2026-12-22']}},[]);
    const scope=()=>s.pendingTaskScope('s','one',{kind:'weekly',weekday:2});
    expect(scope()).toBe('open');
    expect(s.pendingTaskScope('s','one',{kind:'weekly',weekday:3})).toBeUndefined();
    expect(s.pendingTaskScope('s','two',{kind:'weekly',weekday:2})).toBeUndefined();
    const start=s.status().starts.find(a=>a.message_id==='one')!;
    const input=f.request(weekly);
    input.request.scope={kind:'open',source_id};
    const original=f.preview({...input,start_id:start.id});
    expect(scope()).toBe('open');
    const revise=(timing:AutomationTiming,id:string,replaces:typeof original)=>
      f.preview({...f.request(timing,id),replaces});
    expect(s.pendingTaskScope('s','one',weekly)).toBe('open');
    const retimed=revise({...weekly,time:'15:30'},'retimed',original);
    expect(s.pendingTaskScope('s','one',weekly)).toBeUndefined();
    expect(s.pendingTaskScope('s','one',{...weekly,time:'15:30'})).toBe('selected');
    const moved=revise({...weekly,weekday:3},'moved',retimed);
    expect(scope()).toBeUndefined();
    expect(s.pendingTaskScope('s','one',{kind:'weekly',weekday:3})).toBe('selected');
    const limited=revise({...weekly,through:'2027-01-16'},'limit',moved);
    expect(scope()).toBeUndefined();
    const skipped=revise({...weekly,skip_dates:['2026-12-22']},'skip',limited);
    expect(scope()).toBeUndefined();
    revise(once,'once',skipped);
    expect(scope()).toBeUndefined();
    expect(s.pendingTaskScope('s','one')).toBe('selected');
  });

  it('requires the unchanged daily clock and original last day for a change of cutoff',()=>{
    const f=fixture(),s=f.service;
    const prior={kind:'daily',time:'16:00',through:'2026-12-23'} as const;
    f.db.exec("INSERT INTO chat_messages VALUES ('one','s','assistant')");
    s.fromAnswer('s','one',{scope:'selected',timing:prior},[]);
    const scope=()=>s.pendingTaskScope('s','one',prior);
    expect(scope()).toBe('selected');
    expect(s.pendingTaskScope('s','one',{...prior,time:'17:00'})).toBeUndefined();
    expect(s.pendingTaskScope('s','one',{kind:'daily',time:prior.time})).toBeUndefined();
    const start=s.status().starts[0]!;
    const review=f.preview({...f.request(prior),start_id:start.id});
    expect(scope()).toBe('selected');
    const shifted=f.preview({...f.request({...prior,through:'2026-12-25'},'later'),replaces:review});
    expect(scope()).toBeUndefined();
    f.preview({...f.request({...prior,skip_dates:['2026-12-22']},'except'),replaces:shifted});
    expect(scope()).toBeUndefined();
  });

  it('distinguishes a selection still to pick from an undecided list and stops describing an approved review as off',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('pick','s','assistant'),('ask','s','assistant')");
    s.fromAnswer('s','pick',{scope:'selected',timing:once},[]);
    s.fromAnswer('s','ask',{scope:'ask',timing:once},[]);
    expect(s.pendingTaskScope('s','pick')).toBe('selected');
    expect(s.pendingTaskScope('s','ask')).toBe('ask');
    expect(s.pendingList('s','pick')).toBeUndefined();
    expect(s.pendingList('other','ask')).toBeUndefined();
    expect(s.pendingList('s','ask')).toMatchObject({scope:'ask',timing:once});
    const pending=s.status().starts.find(a=>a.message_id==='pick')!;
    const ref=f.preview({...f.request(),start_id:pending.id});
    s.activate(ref);
    expect(s.pendingTaskScope('s','pick')).toBeUndefined();
    expect(s.status().jobs).toHaveLength(1);
    f.revoke();
    expect(s.pendingTaskScope('s','ask')).toBeUndefined();
    expect(s.pendingList('s','ask')).toBeUndefined();
  });

  it('persists a partial draft, applies only the chosen correction and rejects stale clients',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('one','s','assistant'),('two','s','assistant'),('other','s','assistant')");
    s.fromAnswer('s','one',{scope:'open',incomplete:{kind:'weekly',weekday:5,through:'2026-12-31'}},[]);
    const start=s.status().starts[0]!;
    const change={id:start.id,revision:1,time_zone:zone,field:'schedule',schedule:{...start.incomplete,time:'09:00'}};
    expect(()=>s.refine({...change,time_zone:'UTC'})).toThrow();
    expect(()=>s.refine({...change,schedule:{kind:'weekly',weekday:9}})).toThrow();
    const timed=s.refine(change);
    expect(timed.timing).toEqual(change.schedule);
    expect(()=>s.refine(change)).toThrow();
    const original={...f.request(),start_id:start.id};
    original.request.scope={kind:'open',source_id};
    original.request.timing=timed.timing!;
    expect(()=>s.preview(original)).toThrow();
    const review=f.preview({...original,start_revision:2});
    s.fromAnswer('s','two',{scope:'due_week',incomplete:{time:'10:30'}},[],[],undefined,[],'one');
    s.fromAnswer('s','other',{scope:'open',timing:once},[]);
    const next=s.status().starts.find(a=>a.message_id==='two')!;
    const reply={id:next.id,time_zone:zone,revision:1,field:'combine',previous:{review}};
    expect(()=>s.refine({...reply,previous:{start_id:s.status().starts.find(a=>a.message_id==='other')!.id}})).toThrow();
    expect(()=>s.refine({...reply,previous:{review:{...review,revision:9}}})).toThrow();
    expect(s.status().reviews).toMatchObject([review]);
    const combined=s.refine(reply);
    expect(combined).toMatchObject({scope:{kind:'due_week'},timing:{...change.schedule,time:'10:30'},previous:{different_list:true}});
    expect(()=>s.activate(review)).toThrow();
    const reopened=f.boot().service;
    expect(reopened.status().starts).toContainEqual(combined);
    expect(reopened.status()).toMatchObject({jobs:[],reviews:[]});
    expect(()=>reopened.refine(reply)).toThrow();
    f.revoke();
    expect(()=>reopened.refine({...change,id:next.id,revision:2})).toThrow();
  });

  it('requires dates for a holiday request, skips closed days after downtime and never reads on them',()=>{
    const f=fixture(),s=f.service;
    f.db.exec("INSERT INTO chat_messages VALUES ('a','s','assistant')");
    const daily={kind:'daily' as const,time:'09:00'};
    s.fromAnswer('s','a',{scope:'open',incomplete:{...daily,choose_dates:true}},[]);
    const a=s.status().starts[0]!;
    const input={...f.request(daily),start_id:a.id};
    input.request.scope={kind:'open',source_id};
    expect(()=>s.preview(input)).toThrow();
    const schedule={...daily,skip_dates:['2026-12-18','2026-12-16','2026-12-16']};
    const edited=s.refine({id:a.id,revision:1,time_zone:zone,field:'schedule',schedule});
    expect(edited.timing).toEqual({...daily,skip_dates:['2026-12-16','2026-12-18']});
    input.request.timing=edited.timing!;
    const review=f.preview({...input,start_revision:2});
    const receipt=s.activate(review);
    expect(receipt.first_at).toBe(friday-86_400_000);
    f.at(friday);
    f.listTasks.mockClear();
    s.tick(()=>false);
    expect(f.listTasks).not.toHaveBeenCalled();
    expect(s.status().jobs[0]?.next_at).toBe(friday+86_400_000);
    expect(s.status().jobs[0]?.last).toBeUndefined();
    f.at(friday+86_400_000);
    s.tick(()=>false);
    expect(s.status().jobs[0]?.last?.tasks).toHaveLength(3);
    expect(nextCheck({kind:'weekly',weekday:5,time:'09:00',skip_dates:['2026-12-18','2026-12-25','2027-01-01']},zone,start))
      .toBe(Date.parse('2027-01-08T09:00-08:00'));
  });
});
