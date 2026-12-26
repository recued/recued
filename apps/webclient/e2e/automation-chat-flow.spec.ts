import { randomBytes } from 'node:crypto';
import { earlierSchedule } from '../../../backend/server/src/__tests__/fixtures/earlier-task-schedule.js';
import Database from 'better-sqlite3';
import { expect, test, type Page } from '@playwright/test';
import { createMailFollowUpFixture, type MailFollowUpFixture } from '../../../backend/server/src/__tests__/fixtures/mail-follow-up-fixture.js';
import { makeChatHandlers } from '../../../backend/server/src/chat-handler.js';
import { createChatStore, ensureChatSchema } from '../../../backend/server/src/storage/chat-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { createAutomationRequests } from '../../../backend/server/src/ai-automation/automation-requests.js';
import { createInvoiceClaims } from '../../../backend/server/src/ai-automation/invoice-claims.js';
import { createInvoiceMonitor } from '../../../backend/server/src/ai-automation/invoice-monitor.js';
import { createAiAutomationStore } from '../../../backend/server/src/ai-automation/ai-automation-store.js';
import { createPreapprovalCodec } from '../../../backend/server/src/storage/preapproval-codec.js';
import type { VerifiedInvoice } from '../../../backend/server/src/ai-automation/verified-invoices.js';
import { meetingReviewTitle, parseChatProposal, proposalReviewText, type ChatProposal } from '../../../backend/server/src/ai-automation/chat-proposal.js';
import { makeAutomationRequestHandlers } from '../../../backend/server/src/ai-automation/request-rpc-handler.js';
import { chatHandlerOrchestrator, webclientCaller } from './helpers/handler-fixtures.js';
import { CHAT_INPUT, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
const signature = {server_kind:'recued' as const, version:'1', instance_id:'automation-flow'};
const session_id='original';
const friday = {kind:'weekly',weekday:5,time:'09:00'} as const;
const draft = {scope:'open',timing:friday} as const;
async function desk(page:Page, db:Database.Database, mail?:MailFollowUpFixture, options?:{
  holdSample?:()=>Promise<void>;legacy?:boolean;
  calendars?:{slugs:string[];list:(input:import('@recued/contracts').CollectionListQuery)=>Promise<unknown>};
  meeting?:import('../../../backend/server/src/ai-automation/meeting-monitor.js').MeetingReader;
  invoices?:ReturnType<typeof createInvoiceMonitor>;
}) {
  ensureChatSchema(db);
  ensureWorkEntitySchema(db);
  const key=randomBytes(32);
  const store=createChatStore(db,()=>key);
  store.createSession({id:session_id,title:'Weekly tasks'});
  const work=createWorkEntityStore(db);
  let now=Date.parse('2026-12-15T10:00:00-08:00');
  work.registerSource({id:'recued.task',top_tier_kind:'task',source_kind:'builtin',
    write_capable:true,source_label:'Recued',registered_at:now});
  const task=work.writeTask({source_id:'recued.task',title:'Order <samples> & supplies'},now);
  if (mail) mail.time(now);
  work.registerSource({id:'recued.commitment',top_tier_kind:'commitment',source_kind:'builtin',
    write_capable:true,source_label:'Recued',registered_at:now});
  work.writeCommitment({source_id:'recued.commitment',statement:'Bring the samples',direction:'outbound',derivation:'user_declared'},now);
  const service=createAutomationRequests({db,work,workspace:'desk',key:()=>key,owner:()=>{},
    ...(mail && {reply:mail.service,mayReadMail:()=>true}),monitors:{work,
      allowed:k=>k==='commitments' || k==='invoices' && !!options?.invoices || k==='meeting' && !!options?.meeting,
      ...(options?.meeting && {meeting:options.meeting}),
      ...(options?.invoices && {invoices:options.invoices})},now:()=>now,allow:()=>true,mayRead:()=>true,zone:()=> 'America/Los_Angeles'});
  const automation=makeAutomationRequestHandlers(service)!.handlers;
  const chat=makeChatHandlers({store,selfSignature:signature,orchestrator:chatHandlerOrchestrator()})!.handlers;
  const client=webclientCaller('browser',{client_token_id:'paired-phone'});
  let turn=0, statusReads=0;
  const append=(id:string,role:'user'|'assistant',content:string)=>store.appendMessage({
    id,session_id,role,content,ts:++turn,target_server:'self',
    picker_at_send:{display_name:'Self',signature},model_used:{provider:'fixture',model_id:'fixture'},
  });
  // The model interpretation is fixed. Everything after it uses real handlers.
  async function propose(question:string,proposal:ChatProposal,replyTo?:string) {
    const user='request'+turn,answer='answer'+turn;
    await append(user,'user',question);
    await append(answer,'assistant',proposalReviewText(proposal,false,undefined,undefined,question));
    await service.fromAnswer(session_id,answer,proposal,[],mail?[mail.reference()]:[],user,[],replyTo);
    return answer;
  }
  await page.exposeFunction('__flowRPC',async (method:string,args:Record<string,unknown>)=>{
    try {
      if (['chat.session.get','chat.sessions.list'].includes(method)) return {result:await chat[method as keyof typeof chat](args as never,client)};
      if (method==='ai_automation.request.status') statusReads++;
      if (Object.hasOwn(automation,method)) {
        const result=await automation[method as keyof typeof automation](args as never,client);
        if (method==='ai_automation.request.rehearse') await options?.holdSample?.();
        if (options?.legacy && result && typeof result==='object') {
          if ('can_rehearse' in result) delete result.can_rehearse;
          if ('monitors' in result) for (const entry of result.monitors?.entries ?? []) delete entry.can_rehearse;
        }
        return {result};
      }
      if (method==='collection.calendar.list' && options?.calendars)
        return {result:{instances:options.calendars.slugs.map(slug=>({platform:'calendar',slug}))}};
      if (method==='collection.list' && options?.calendars && args.platform==='calendar')
        return {result:await options.calendars.list(args as unknown as import('@recued/contracts').CollectionListQuery)};
      if (method==='schedules.list') return {result:{schedules:[],working_day_calendars:[
        {calendar_id:'closed',name:'Winter holidays',revision:1,closed_dates:['2026-12-18','2026-12-25']},
      ]}};
      if (method==='work_entity.list'&&args.kind==='task'){
        const entities=work.listTasks({source_id:'recued.task'}).map(t=>({...t,_kind:'task'}));
        return {result:{entities,total:entities.length}};
      }
    } catch(err) {
      return {error:{code:'conflict',message:err instanceof Error?err.message:String(err)}};
    }
  });
  await page.addInitScript(()=>Object.assign(window,{
    __connectionsFixture:(method:string,args:unknown)=>
      (window as unknown as {__flowRPC(method:string,args:unknown):Promise<unknown>}).__flowRPC(method,args),
  }));
  // Keep the compact default in the ordinary suite. The opt-in Chrome
  // projects also exercise the full desktop composer.
  const viewport=test.info().project.use.viewport ?? {width:360,height:740};
  await page.setViewportSize(viewport);
  return {task,work,service,propose,append,db,key,statusReads:()=>statusReads,at:(at:number)=>{now=at;},
    open:async(mode:'initial'|'reload'='initial')=>{
      if (mode==='reload') await page.reload();
      else await page.goto(HARNESS_URL+'?chat-branch=1#chat/session/'+session_id);
      // Chat can replace the transcript several times as its initial
      // reads finish. WebKit drops a click if the button moves to a new
      // pane between pointer down and up, even at the same coordinates.
      // Wait for a stable card and pane before the first real click.
      // Poll the resolved boolean. waitForFunction treats the pending
      // promise as truthy even when the frame check resolves to false.
      await expect.poll(()=>page.evaluate(async(reloaded)=>{
        if (!window.__app?.ready) return false;
        // After a failed correction the only card belongs to the earlier
        // answer. A new message can have no flow of its own.
        const cards=document.querySelectorAll('.chat-flow');
        const card=document.querySelector('[data-current-chat-flow] .chat-flow')
          ?? (reloaded && cards.length===1 ? cards[0] : undefined);
        const target=card?.querySelector('button');
        const pane=card?.closest('.chat-thread-messages');
        if (!card || !pane || !target) return false;
        // A long frame can consume the entire settling interval. Check
        // that the control itself also survives several painted frames.
        const bounds=target.getBoundingClientRect();
        let frames=0;
        const start=performance.now();
        do {
          await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
          if (!pane.isConnected || !pane.contains(card) || !card.contains(target)) return false;
          const now=target.getBoundingClientRect();
          if (bounds.x!==now.x || bounds.y!==now.y || bounds.width!==now.width || bounds.height!==now.height) return false;
          frames++;
        } while (frames<8 || performance.now()-start<250);
        return true;
      },mode==='reload'),{message:'Chat flow and its first action are stable',timeout:15_000}).toBe(true);
    }};
}

test('Chat keeps the selected saved report’s time and query for one extra day',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    const input={submission_id:'original',request:{destination:'today',time_zone:'America/Los_Angeles',
      scope:{kind:'due_week',source_id:'recued.task'},timing:{kind:'weekly',weekday:1,time:'14:30'}}} as const;
    const weekly=f.service.preview(input);
    if (!('status' in weekly) || weekly.status!=='review') throw Error('No weekly report');
    f.service.activate({id:weekly.id,revision:weekly.revision});
    await f.propose('Give me the Monday report tomorrow only.',{scope:'saved_once',incomplete:{kind:'once',date:'2026-12-16'}});
    await f.open();
    await page.getByRole('button',{name:'Choose report'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect(form.getByLabel('Weekly task report')).toHaveValue('');
    await form.getByLabel('Weekly task report').selectOption({index:1});
    await expect(form.getByLabel('Extra date')).toHaveValue('2026-12-16');
    await form.getByRole('button',{name:'Review extra check'}).click();
    await expect(form).toContainText('14:30');
    // The saved report repeats. This extra check uses the list as it stands on that date.
    for (const [language,atCheck] of [
      ['es','a la hora indicada'],['ja','指定した時刻に'],['zh-Hant','在指定時間'],['en','at the scheduled time'],
    ] as const) {
      await form.locator('[name=language]').selectOption(language);
      await expect(form).toContainText(atCheck);
      await expect(form).not.toContainText(/cada vez|毎回|每次檢查|each time/i);
    }
    await expect(form.getByRole('button',{name:'Turn on'})).toHaveCount(0);
    expect(f.service.status().jobs).toHaveLength(1);
    await form.getByRole('button',{name:'Check once'}).click();
    await expect(form).toContainText('Task check saved');
    expect(f.service.status().jobs.map(j=>j.request)).toEqual(expect.arrayContaining([input.request,
      {...input.request,timing:{kind:'once',date:'2026-12-16',time:'14:30'}}]));
  } finally {db.close();}
});

async function invoiceDesk(page:Page,db:Database.Database,list=false){
  ensureChatSchema(db);
  const at=()=>Date.parse('2026-12-15T10:00:00-08:00');
  const row:VerifiedInvoice={id:'one',identity:'row-one',revision:1,facts:{ref:'B-83',client_name:'Taylor',
    invoice_key:'invoice-book:one',client_email:'taylor@example.test',outstanding:'75.0000',currency:'USD',due_on:'2026-12-10',status:'open'}};
  const rows=[row];
  const book={identity:()=> 'source',get:(id:string)=>rows.find(r=>r.id===id),
    byRef:(ref:string)=>{const found=rows.find(r=>r.facts.ref===ref);expect(found).toBeDefined();return found!;},
    open:()=>{if(!list)throw Error('Whole-book read');return rows;}};
  const claims=createInvoiceClaims(db,book,()=> 'work-1',()=>true,()=>true);
  const key=randomBytes(32), store=createAiAutomationStore(db,createPreapprovalCodec(()=>key),at);
  const dish={dish_id:'desk',recipe_id:'answer-mail',enabled:true,ai_automation:{
    switched_over:true,grid:{preset:'balanced'},model_source_id:'slot_1'}};
  const sent:string[]=[];
  claims.connect({store,dishes:()=>[dish],dishById:()=>dish,ownerTimeZone:()=> 'America/Los_Angeles',now:at,
    books:{open:async()=>[],get:async()=>null},ownAddresses:()=>new Set(['owner@example.test']),customerJobsFollowsUp:()=>false,
    mailbox:()=>({send_capable:true,receives:true}),reads:()=>true,mailboxList:()=>[{slug:'work',address:'owner@example.test'}],
    ask:async()=>{throw Error('Unexpected recurring approval');},readMail:()=>null,sendMail:async(slug,input)=>{
      input.before_dispatch!();
      expect(slug).toBe('work');
      expect(input.to).toEqual(['taylor@example.test']);
      sent.push(input.body_text!);
      return {message_id:'accepted',source_id:'work',_collection:'data.mail',_id:null,sent_at:at()};
    }});
  const f=await desk(page,db,undefined,{invoices:createInvoiceMonitor(book,claims)});
  return {f,row,rows,sent};
}

for (const mixed of [false,true]) test('Chat reviews '+(mixed?'selected and newly overdue':'only newly overdue')+' invoices without asking for a schedule',async({page})=>{
  const db=new Database(':memory:');
  try {
    const {f,sent}=await invoiceDesk(page,db,true);
    const instruction=mixed ? 'Prepare reminders for this one invoice and newly overdue invoices.'
      : 'Whenever an invoice becomes overdue, prepare a reminder. Leave existing overdue invoices alone.';
    const proposal=parseChatProposal({scope:'invoices',instruction},instruction)!;
    await f.propose(instruction,proposal);
    await f.open();
    const flow=page.locator('[data-current-chat-flow] .chat-flow');
    await expect(flow).toContainText(mixed?'1 invoice you choose':'Skip invoices already overdue');
    await expect(flow).not.toContainText('B-83');
    await flow.getByRole('button',{name:'Review reminders'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await form.getByLabel('Send from').selectOption({index:1});
    await expect(form.getByLabel('Stop after this day')).toBeVisible();
    const numbers=form.getByLabel('Invoice numbers, separated by commas');
    if (mixed) await numbers.fill('B-83, B-84');
    else await expect(numbers).toBeHidden();
    await form.getByLabel('Stop after this day').fill('2026-12-31');
    for (const name of ['How often?','Which invoices?','What do you want?']) await expect(form.getByLabel(name)).toBeHidden();
    const review=form.getByRole('button',{name:'Review',exact:true});
    if (mixed) {
      await review.click();
      await expect(form.getByRole('alert')).toContainText('exactly 1 invoice number');
      expect(f.service.status().monitors!.entries).toEqual([]);
      await numbers.fill('B-83');
    }
    await review.click();
    await expect(form).toContainText(mixed?'Selected and new':'New overdue only');
    await expect(form).toContainText('Ask you before every email');
    if (mixed) await expect(form).toContainText('taylor@example.test');
    else await expect(form).not.toContainText('taylor@example.test');
    expect(f.service.status().monitors!.entries.map(e=>e.state)).toEqual(['review']);
    expect(sent).toEqual([]);
  } finally {db.close();}
});

test('A private alert keeps checking until paid and rejects another invoice before reading the book',async({page})=>{
  const db=new Database(':memory:');
  try {
    const {f,sent}=await invoiceDesk(page,db);
    await f.propose('Check invoice B-83 every day at 9 until paid. Alert me if it is still open after two weeks.',
      {scope:'invoices',timing:{kind:'daily',time:'09:00'},invoice_ref:'B-83',invoice_zone:'America/Los_Angeles',
        invoice_limit:{kind:'unpaid',alert_after_days:14}});
    await f.open();
    const flow=page.locator('[data-current-chat-flow] .chat-flow');
    await expect(flow).toContainText('until paid');
    await expect(flow).not.toContainText('B-83');
    await flow.getByRole('button',{name:'Review check'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect(form.getByLabel('Flag in Needs you')).toHaveValue('14');
    await expect(form.getByLabel('Flag in Needs you')).not.toBeEditable();
    await expect(form.getByLabel('Time in')).toHaveValue('09:00');
    await expect(form.getByLabel('Time in')).not.toBeEditable();
    for (const name of ['Last day','Send from']) await expect(form.getByLabel(name)).toBeHidden();
    const number=form.getByLabel('Invoice number from your request');
    await expect(number).toHaveValue('');
    await number.fill('B-84');
    const review=form.getByRole('button',{name:'Review',exact:true});
    await review.click();
    await expect(form.getByRole('alert')).toContainText('same invoice number');
    expect(f.service.status().monitors!.entries).toEqual([]);
    await number.fill('B-83');
    await review.click();
    await expect(form).toContainText('B-83');
    expect(f.service.status().monitors!.entries.map(e=>e.state)).toEqual(['review']);
    expect(sent).toEqual([]);
  } finally {db.close();}
});

test('A deadline leaves the clock blank even after a model guesses a daily time',async({page})=>{
  const db=new Database(':memory:');
  try {
    const {f,sent}=await invoiceDesk(page,db);
    const through='2026-12-18';
    const instruction='Check invoice B-83 every day through Friday.';
    const proposal={scope:'invoices',invoice_ref:'B-83',invoice_zone:'America/Los_Angeles',
      invoice_limit:{kind:'daily_until',through}} as const;
    await f.propose(instruction,{...proposal,timing:{kind:'daily',time:'13:45',through}});
    expect(f.service.status().starts).toEqual([]);
    await f.propose(instruction,proposal);
    const saved=f.service.status().starts[0]!;
    expect(saved.timing).toBeUndefined();
    expect(JSON.stringify(saved)).not.toContain('B-83');
    await f.open();
    const flow=page.locator('[data-current-chat-flow] .chat-flow');
    await expect(flow).toContainText(through);
    await flow.getByRole('button',{name:'Choose time'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect(form.getByLabel('Time in')).toHaveValue('');
    await form.getByLabel('Time in').fill('16:20');
    for (const name of ['Last day','Send from','Flag in Needs you']) await expect(form.getByLabel(name)).toBeHidden();
    const number=form.getByLabel('Invoice number from your request');
    await number.fill('B-84');
    const review=form.getByRole('button',{name:'Review',exact:true});
    await review.click();
    await expect(form.getByRole('alert')).toContainText('same invoice number');
    expect(f.service.status().monitors!.entries).toEqual([]);
    await number.fill('B-83');
    await review.click();
    await expect(form).toContainText('B-83');
    const entries=f.service.status().monitors!.entries;
    expect(entries.map(e=>e.state)).toEqual(['review']);
    expect(entries[0]!.next_at).toBe(Date.parse('2026-12-15T16:20:00-08:00'));
    expect(sent).toEqual([]);
  } finally {db.close();}
});

test('A month-end watch leaves email and sender unchosen and holds the last day through review',async({page})=>{
  const db=new Database(':memory:');
  try {
    const {f,sent}=await invoiceDesk(page,db,true);
    await f.propose('Watch for newly overdue invoices through the end of this month.',
      {scope:'invoices',invoice_zone:'America/Los_Angeles',invoice_limit:{kind:'new_overdue',through:'2026-12-31'}});
    await f.open();
    await page.getByRole('button',{name:'Review options',exact:true}).click();
    const form=page.locator('.private-checks dialog[open]');
    const choice=form.getByLabel('What do you want?');
    await expect(choice).toHaveValue('');
    await expect(form.getByLabel('Send from')).toBeHidden();
    const review=form.getByRole('button',{name:'Review',exact:true});
    await expect(review).toBeHidden();
    expect(f.service.status().monitors!.entries).toEqual([]);
    await choice.selectOption('reminders');
    await expect(review).toBeHidden();
    await expect(form.getByLabel('Stop after this day')).toHaveValue('2026-12-31');
    await expect(form.getByLabel('Stop after this day')).not.toBeEditable();
    await expect(form.getByLabel('Send from')).toHaveValue('');
    await form.getByLabel('Send from').selectOption({index:1});
    await review.click();
    await expect(form).toContainText('New overdue only');
    await expect(form).toContainText('Ask you before every email');
    await expect(form).not.toContainText('taylor@example.test');
    expect(f.service.status().monitors!.entries.map(e=>e.state)).toEqual(['review']);
    expect(sent).toEqual([]);
  } finally {db.close();}
});

test('Chat checks the selected invoice again and sends the refreshed email only after explicit approval',async({page})=>{
  const db=new Database(':memory:');
  try {
    const {f,row,sent}=await invoiceDesk(page,db);
    await f.propose('Send one invoice reminder to Taylor.',{scope:'invoice_once'});
    await f.open();
    await page.getByRole('button',{name:'Choose invoice'}).click();
    const form=page.locator('.private-checks dialog[open]');
    const action=(name:string)=>form.getByRole('button',{name,exact:true});
    await form.getByLabel('Invoice number',{exact:true}).fill('B-83');
    await form.getByLabel('Send from').selectOption({index:1});
    await action('Review').click();
    await expect(form).toContainText('To taylor@example.test');
    await expect(form).toContainText('$75.00');
    expect(sent).toEqual([]);
    row.revision++;
    row.facts={...row.facts,outstanding:'91.0000'};
    await action('Approve and send once').click();
    await expect(form.getByRole('alert')).toContainText('changed');
    expect(sent).toEqual([]);
    await action('Refresh review').click();
    await expect(form).toContainText('$91.00');
    const body=f.service.status().monitors!.entries[0]!.steps.at(-1);
    expect(sent).toEqual([]);
    await action('Approve and send once').click();
    await expect(form).toContainText('mailbox accepted');
    expect(sent).toEqual([body]);
    await expect(action('Approve and send once')).toHaveCount(0);
  } finally {db.close();}
});

test('Chat previews current overdue invoices privately and keeps approvals separate',async({page})=>{
  const db=new Database(':memory:');
  try {
    const {f,row,rows,sent}=await invoiceDesk(page,db,true);
    const add=(id:string,due_on='2026-12-10')=>rows.push({id,identity:'row-'+id,revision:1,
      facts:{...row.facts,invoice_key:'invoice-book:'+id,ref:id,client_name:'Client <'+id+'>',client_email:id+'@example.test',due_on}});
    add('B-84');
    add('B-85','2026-09-01');
    await f.propose('Show separate reminders for all overdue invoices just this once.',{scope:'invoice_overdue_once'});
    await f.open();
    await page.getByRole('button',{name:'Preview overdue invoices'}).click();
    const form=page.locator('.private-checks dialog[open]');
    const action=(name:string)=>form.getByRole('button',{name,exact:true});
    await expect(form.getByLabel('How often?')).toBeHidden();
    await form.getByLabel('Send from').selectOption({index:1});
    await action('Preview emails').click();
    await expect(form).toContainText('B-85 · No remaining dates');
    await expect(form).toContainText('Client <B-84>');
    await expect(action('Approve and send once')).toHaveCount(0);
    expect(f.service.status().monitors!.entries).toEqual([]);
    add('B-86');
    await action('Review B-84').click();
    await expect(form).toContainText('b-84@example.test');
    await expect(form).not.toContainText('taylor@example.test');
    await action('Discard').click();
    await expect(form).toContainText('Discarded.');
    await expect(action('Review B-86')).toHaveCount(0);
    row.revision++;
    row.facts={...row.facts,outstanding:'91.0000'};
    await action('Review B-83').click();
    await expect(form.getByRole('alert')).toContainText('changed');
    await action('Check again').click();
    await expect(action('Review B-86')).toBeVisible();
    await action('Review B-83').click();
    await expect(form).toContainText('$91.00');
    await expect(form).not.toContainText('b-84@example.test');
    row.revision++;
    row.facts={...row.facts,outstanding:'21.0000'};
    await action('Approve and send once').click();
    await expect(form.getByRole('alert')).toContainText('changed');
    await action('Refresh review').click();
    await expect(form).toContainText('$21.00');
    expect(sent).toEqual([]);
    await action('Approve and send once').click();
    await expect(form).toContainText('mailbox accepted');
    await expect(form).not.toContainText('91.0000');
    await expect(action('Review B-83')).toHaveCount(0);
    await action('Close').click();
    await expect(page.getByRole('button',{name:'Preview overdue invoices'})).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('$21.00');
    expect(f.service.status().jobs).toEqual([]);
  } finally {db.close();}
});

test('Chat shows a private sample and approves only the changed weekly flow, then reports the real result',async ({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Show my open tasks Fridays at 9 am.',draft);
    await f.open();
    const card=page.locator('.chat-flow');
    await expect(card).toContainText('Every Friday at 09:00');
    await expect(card).toContainText('Read only');
    const input=page.locator('['+CHAT_INPUT+']');
    await expect(card.getByText('When',{exact:true})).toBeInViewport();
    const compact=await page.evaluate(()=>matchMedia('(max-width:600px), (max-height:650px)').matches);
    if (compact) await page.getByRole('button',{name:'Chat tools'}).click();
    else {
      await expect(page.getByRole('button',{name:'Chat tools'})).toBeHidden();
      await input.click();
    }
    await expect(input).toBeFocused();
    await expect(page.getByRole('button',{name:'Chat tools'})).toBeHidden();
    await card.getByRole('button',{name:'Try it'}).click();
    await expect(card.getByRole('status')).toContainText('Order <samples> & supplies');
    expect(f.service.status()).toMatchObject({jobs:[],reviews:[]});
    await input.fill('An unfinished message');
    await card.getByRole('button',{name:'Change in Chat'}).click();
    await expect(input).toHaveValue('An unfinished message');
    await expect(card.getByRole('status')).toContainText('Finish your current message');
    await input.fill('');
    await card.getByRole('button',{name:'Review check'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect(form.getByRole('button',{name:'Turn on'})).toBeVisible();
    expect(await form.evaluate(el=>el.matches(':modal'))).toBe(false);
    const previous=f.service.status().reviews[0]!;
    await form.getByRole('button',{name:'Try with past cases'}).click();
    await expect(form).toContainText('No matching check from last week');
    await form.getByRole('button',{name:'Change in Chat'}).click();
    await expect(form).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    expect(f.service.status().reviews[0]).toMatchObject({id:previous.id,revision:previous.revision});
    await f.propose('Thursday instead.',{...draft,timing:{...friday,weekday:4}});
    await f.open('reload');
    await expect(card.last()).toContainText('Compared with the previous draft');
    await card.last().getByRole('button',{name:'Choose tasks and time'}).click();
    await form.getByRole('button',{name:'Review check'}).click();
    await expect(form.getByRole('alert')).toContainText('replace');
    expect(f.service.status().reviews).toHaveLength(1);
    await form.locator('[name=previous-draft]').selectOption('replace');
    await form.getByRole('button',{name:'Review check'}).click();
    await expect(form.locator('.flow-changes')).toContainText('Thursday');
    expect(()=>f.service.activate({id:previous.id,revision:previous.revision})).toThrow();
    expect(f.service.status().jobs).toHaveLength(0);
    await form.getByRole('button',{name:'Edit'}).click();
    await form.locator('[name=time]').fill('10:30');
    await form.getByRole('button',{name:'Review check'}).click();
    await expect(form.locator('.flow-changes')).toContainText('10:30');
    await form.getByRole('button',{name:'Try it'}).click();
    await expect(form.getByRole('status')).toContainText('Nothing was scheduled');
    expect(await form.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await form.getByRole('button',{name:'Turn on'}).click();
    await expect(form).toContainText('Task check saved');
    await form.getByRole('button',{name:'Close'}).click();
    await expect(card).toContainText('Every Thursday at 10:30');
    const status=f.service.status();
    expect(status.jobs).toHaveLength(1);
    expect(status.jobs[0]!.request.timing).toEqual({...friday,weekday:4,time:'10:30'});
    const next=Date.parse('2026-12-17T10:30:00-08:00');
    f.at(next);
    f.work.writeTask({source_id:'recued.task',title:'Added after review'},next-1);
    f.service.tick(()=>false);
    await card.getByRole('button',{name:'Refresh'}).click();
    await card.getByText('Last check',{exact:false}).click();
    await expect(card).toContainText('Added after review');
    await card.getByRole('button',{name:'View flow'}).click();
    await form.getByRole('button',{name:'Pause',exact:true}).click();
    await expect(form).toContainText('Paused');
    await form.getByRole('button',{name:'Stop',exact:true}).click();
    await expect(form).toContainText('Stopped');
    expect(f.service.status().jobs[0]?.status).toBe('stopped');
  } finally {db.close();}
});

test('an edit that removes the Chat end date needs a fresh confirmation before preview',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Check open tasks daily at 10:45 through Friday.',{scope:'open',timing:{kind:'daily',time:'10:45',through:'2026-12-18'}});
    await f.open();
    await page.locator('.chat-flow').getByRole('button',{name:'Choose tasks and time'}).click();
    const form=page.locator('dialog.private-review[open]');
    const confirm=form.getByRole('checkbox',{name:'I checked this schedule'});
    const end=form.locator('[name=through]');
    await expect(end).toHaveValue('2026-12-18');
    await expect(confirm).toBeHidden();
    await end.fill('');
    await confirm.check();
    await end.fill('2026-12-20');
    await expect(confirm).not.toBeChecked();
    await end.fill('');
    await form.getByRole('button',{name:'Review check'}).click();
    await expect(form.getByRole('alert')).toContainText('Check the schedule');
    expect(f.service.status().reviews).toHaveLength(0);
    await confirm.check();
    await form.getByRole('button',{name:'Review check'}).click();
    await expect(form.getByRole('button',{name:'Turn on'})).toBeVisible();
    expect(f.service.status().jobs).toHaveLength(0);
    expect(f.service.status().reviews[0]?.request.timing).toEqual({kind:'daily',time:'10:45'});
  } finally {db.close();}
});

for (const stage of ['draft','review']) test('a phone rechecks a repeated Chat '+stage+' from an earlier server before approval',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Check my open tasks this morning at 10:45.',{scope:'open',timing:{kind:'daily',time:'10:45'}});
    const start=f.service.status().starts[0]!;
    if (stage==='review') {
      const saved=f.service.preview({submission_id:'old',start_id:start.id,request:{destination:'today',
        time_zone:'America/Los_Angeles',scope:start.scope!,timing:start.timing!}});
      if (!('status' in saved) || saved.status!=='review') throw new Error('Missing earlier review');
      earlierSchedule(f,'desk','automation_proposals',saved.id,1);
    } else earlierSchedule(f,'desk','automation_chat_starts',start.id,1);
    await f.open();
    const card=page.locator('.chat-flow');
    const dialog=page.locator('dialog.private-review[open]');
    if (stage==='review') {
      await card.getByRole('button',{name:'Review task check'}).click();
      await expect(dialog.getByRole('button',{name:'Turn on'})).toHaveCount(0);
      await expect(dialog.getByRole('note')).toContainText('confirm when');
      await dialog.getByRole('button',{name:'Edit',exact:true}).click();
    } else await card.getByRole('button',{name:'Check schedule'}).click();
    const confirm=dialog.getByRole('checkbox',{name:'I checked this schedule'});
    await expect(confirm).not.toBeChecked();
    await confirm.check();
    await dialog.locator('[name=kind]').selectOption('once');
    await dialog.getByLabel('Date',{exact:true}).fill('2026-12-15');
    await expect(confirm).not.toBeChecked();
    const preview=dialog.getByRole('button',{name:'Review check'});
    await preview.click();
    await expect(dialog.getByRole('alert')).toContainText('Check the schedule');
    expect(f.service.status().jobs).toHaveLength(0);
    await confirm.check();
    await preview.click();
    await expect(dialog.getByRole('button',{name:'Check once'})).toBeVisible();
    expect(f.service.status().jobs).toHaveLength(0);
    await dialog.getByRole('button',{name:'Check once'}).click();
    await expect(dialog).toContainText('Task check saved');
    expect(f.service.status().jobs).toMatchObject([{request:{timing:{kind:'once',date:'2026-12-15',time:'10:45'}}}]);
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await expect(card).toContainText('at the scheduled time');
    await card.getByRole('button',{name:'View flow'}).click();
    await expect(dialog).toContainText('at the scheduled time');
    await expect(dialog).not.toContainText('each time');
  } finally {db.close();}
});

test('the Spanish Chat summary and task review agree before the owner discards the check',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Cada viernes a las 9 revisa todas mis tareas pendientes.',draft);
    await f.open();
    const summary=page.locator('.chat-thread-messages').getByText(/todas las tareas pendientes de Recued.*Cada viernes a las 09:00.*hasta que confirmes/);
    await expect(summary).toBeVisible();
    expect(await summary.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.locator('.chat-flow').getByRole('button',{name:'Review check'}).click();
    const dialog=page.locator('dialog.private-review[open]');
    await dialog.locator('[name=language]').selectOption('es');
    await expect(dialog).toContainText('Todas las tareas pendientes');
    await expect(dialog).toContainText(/viernes.*09:00/);
    await expect(dialog).toContainText('La lista se actualiza cada vez.');
    expect(f.service.status().jobs).toEqual([]);
    await dialog.getByRole('button',{name:'Descartar'}).click();
    await expect(dialog).toHaveCount(0);
    expect(f.service.status().reviews).toEqual([]);
    expect(f.service.status().jobs).toEqual([]);
  } finally {db.close();}
});

test('a later failed change warns the owner before approving the earlier schedule',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    const answer=await f.propose('Each Friday at nine show open tasks.',draft);
    await f.open();
    const card=page.locator('.chat-flow');
    await card.getByRole('button',{name:'Review check'}).click();
    const dialog=page.locator('dialog.private-review[open]');
    await expect(dialog).toContainText('09:00');
    await expect(dialog.getByRole('note')).toHaveCount(0);
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await f.append('later','user','Move it to 2 pm instead.');
    await f.append('failed','assistant',f.service.taskChangeNotice(session_id,answer)!);
    await f.open('reload');
    await card.getByRole('button',{name:'Review task check'}).click();
    await expect(dialog.getByRole('note')).toContainText('earlier message');
    await expect(dialog).toContainText('09:00');
    await dialog.locator('[name=language]').selectOption('es');
    await expect(dialog.getByRole('note')).toContainText('mensaje anterior');
    await dialog.getByRole('button',{name:'Descartar'}).click();
    await expect(dialog).toHaveCount(0);
    expect(f.service.status().reviews).toEqual([]);
    expect(f.service.status().jobs).toEqual([]);
  } finally {db.close();}
});

test('a changed list cannot be approved from an old sample',async ({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Each Friday at nine show open tasks.',draft);
    await f.open();
    const card=page.locator('.chat-flow');
    await card.getByRole('button',{name:'Review check'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect(form).toContainText('Order <samples>');
    f.work.writeTask({...f.task,done:true},Date.parse('2026-12-15T10:00:01-08:00'));
    await form.getByRole('button',{name:'Try it'}).click();
    await expect(form.getByRole('alert')).toContainText('tasks changed');
    await form.getByRole('button',{name:'Turn on'}).click();
    await expect(form.getByRole('alert')).toContainText('tasks or their source changed');
    expect(f.service.status().jobs).toHaveLength(0);
    await form.getByRole('button',{name:'Discard'}).click();
    await expect(page.locator('.private-checks dialog[open]')).toHaveCount(0);
    expect(f.service.status().reviews).toHaveLength(0);
  } finally {db.close();}
});

test('a monitor shows its checked steps before approval and the private result after the tick',async ({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Show commitments every Friday at nine.',{scope:'commitments',timing:friday});
    await f.open();
    const card=page.locator('.chat-flow');
    await card.getByRole('button',{name:'My open commitments'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await form.getByRole('button',{name:'Review',exact:true}).click();
    await expect(form).toContainText('Currently 1 pending');
    await form.getByRole('button',{name:'Try it'}).click();
    await expect(form.getByRole('status')).toContainText('Rehearsal · Open commitments');
    await expect(form.getByRole('status')).toContainText('I promised · Bring the samples');
    expect(f.service.status().monitors?.entries[0]?.notices).toEqual([]);
    expect(f.service.status().monitors?.entries[0]?.state).toBe('review');
    const old=f.service.status().monitors!.entries[0]!;
    await form.getByRole('button',{name:'Edit'}).click();
    await form.locator('input[name=time]').fill('08:30');
    await form.getByRole('button',{name:'Review',exact:true}).click();
    await expect(form.locator('.flow-changes')).toContainText('08:30');
    expect(()=>f.service.monitor({action:'activate',id:old.id,revision:old.revision})).toThrow();
    expect(f.service.status().monitors?.entries).toHaveLength(1);
    await form.getByRole('button',{name:'Start private check'}).click();
    await expect(form.getByRole('button',{name:'Pause'})).toBeVisible();
    await form.getByRole('button',{name:'Close'}).click();
    await expect(card).toContainText('Currently 1 pending');
    f.at(Date.parse('2026-12-18T09:00-08:00'));
    f.service.tick(()=>false);
    await card.getByRole('button',{name:'Refresh'}).click();
    await card.getByRole('button',{name:'View flow'}).click();
    await expect(form).toContainText('Bring the samples');
  } finally {db.close();}
});

test('Chat names the selected meeting on the phone draft before opening its review',async({page})=>{
  const db=new Database(':memory:');
  try {
    const event={slug:'work',record_id:'selected'};
    const title='Review <budget> & plans';
    const f=await desk(page,db,undefined,{meeting:(ref,now)=>{
      expect(ref).toEqual(event);
      return {identity:'first',title,start:now+3600000,end:now+7200000,cancelled:false,
        note:{key:'one',title:'Agenda',body:'- [ ] Bring samples'}};
    }});
    const proposal={scope:'meeting',minutes:120} as const;
    const reads=[{tool_name:'calendar.search',args:event,result:{ok:true,result:{matches:[
      {collection_slug:event.slug,record_id:event.record_id,hot_fields:{summary:title}},
    ]}}}];
    await f.append('request','user','List my follow-ups two hours after the meeting.');
    await f.append('answer','assistant',proposalReviewText(proposal,false,undefined,meetingReviewTitle(event,reads)));
    await f.service.fromAnswer(session_id,'answer',proposal,reads,[],'request',[event]);
    await f.open();
    const card=page.locator('[data-current-chat-flow] .chat-flow');
    // The answer can be above the scroll port when Chat follows the latest card.
    await expect(card.getByText(title,{exact:true})).toBeInViewport();
    expect(f.service.status().monitors?.entries).toHaveLength(0);
    await card.getByRole('button',{name:'After this meeting'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect(form.getByRole('heading',{name:title})).toBeVisible();
    await expect(form.getByLabel('Minutes after the confirmed end')).toHaveValue('120');
    await form.getByRole('button',{name:'Review',exact:true}).click();
    await expect(form).toContainText(title);
    await expect(form).toContainText('120 minutes');
    expect(f.service.status().monitors?.entries).toMatchObject([{state:'review',kind:'meeting',title}]);
  } finally {db.close();}
});

test('a meeting change is optional, keeps the delay and starts only the occurrence reviewed on the phone',async({page})=>{
  const db=new Database(':memory:');
  try {
    const current={slug:'work',record_id:'original'};
    const title='Planning <today> & next week';
    const start=Date.parse('2026-12-15T12:00-08:00');
    const row=(record_id:string,offset:number)=>({record_id,hot_fields:{summary:title,status:'confirmed',is_all_day:false,
      start_at:start+offset,end_at:start+offset+3600000}});
    const meetings=[row('original',0),row('early',3600000),row('late',7200000)];
    const f=await desk(page,db,undefined,{calendars:{slugs:['work'],list:async args=>{
      expect(args).toMatchObject({slug:'work',filters:{status:'confirmed',is_all_day:false},
        calendar_window:{from:Date.parse('2026-12-15T08:00Z'),before:Date.parse('2026-12-16T08:00Z')}});
      return {records:meetings};
    }},meeting:ref=>{
      const event=meetings.find(m=>m.record_id===ref.record_id)!.hot_fields;
      return {identity:ref.record_id,title,start:event.start_at,end:event.end_at,cancelled:false,
        note:{key:ref.record_id,title:'Agenda',body:'- [ ] Follow up on '+ref.record_id}};
    }});
    await f.append('request','user','Check the notes 40 minutes after this meeting.');
    const reads=[{tool_name:'calendar.search',args:current,result:{ok:true,result:{matches:[
      {collection_slug:current.slug,...meetings[0]},
    ]}}}];
    await f.append('answer','assistant','Review the meeting.');
    f.service.fromAnswer(session_id,'answer',{scope:'meeting',minutes:40},reads,[],'request',[current]);
    await f.open();
    const card=page.locator('[data-current-chat-flow] .chat-flow');
    const form=page.locator('.private-checks dialog[open]');
    const choose=card.getByRole('button',{name:'Choose a different meeting'});
    const action=(name:string)=>form.getByRole('button',{name,exact:true});
    const minutes=form.getByLabel('Minutes after the confirmed end');
    const delay=()=>f.service.status().starts[0]!.monitor;
    await choose.click();
    await expect(minutes).toHaveValue('40');
    await expect(form).toContainText('Current meeting · '+title);
    await expect(form.getByRole('radio')).toHaveCount(2);
    const choices=form.getByRole('radio',{name:/Planning <today> & next week/});
    await expect(choices).toHaveCount(2);
    await expect(choices.first()).not.toBeChecked();
    await expect(choices.last()).not.toBeChecked();
    await form.getByRole('radio').last().check();
    await action('Close').click();
    await expect(choose).toBeVisible();
    expect(delay()).toEqual({kind:'meeting',event:current,minutes:40});
    expect(f.service.status().monitors?.entries).toEqual([]);
    await card.getByRole('button',{name:'After this meeting'}).click();
    await minutes.fill('1');
    await action('Choose a different meeting').click();
    await expect(minutes).toHaveValue('1');
    await action('Review new meeting').click();
    await expect(form.getByRole('alert')).toContainText('Choose a meeting');
    await form.getByRole('radio').last().check();
    await expect(form.getByRole('alert')).toHaveCount(0);
    await action('Review new meeting').click();
    await expect(form).toContainText('1 minute after');
    await expect(form).toContainText(title);
    expect(delay()).toEqual({kind:'meeting',event:{slug:'work',record_id:'late'},minutes:1});
    await action('Try it').click();
    await expect(form.getByRole('status')).toContainText('Follow up on late');
    await action('Edit').click();
    await expect(minutes).toHaveValue('1');
    await minutes.fill('0');
    await action('Review').click();
    await expect(form).toContainText('0 minutes after');
    await expect(form).not.toContainText('Follow up on late');
    await action('Close').click();
    await expect(choose).toBeVisible();
    const pending=f.service.status().monitors!.entries[0]!;
    await f.open('reload');
    await choose.click();
    await expect(minutes).toHaveValue('0');
    await form.getByRole('radio').last().check();
    await action('Review new meeting').click();
    await expect(action('Start private check')).toBeVisible();
    expect(f.service.status().monitors?.entries).toMatchObject([{id:pending.id,revision:pending.revision+1,state:'review'}]);
    expect(()=>f.service.monitor({action:'activate',id:pending.id,revision:pending.revision})).toThrow(/changed/);
    await action('Try it').click();
    await expect(form.getByRole('status')).toContainText('Follow up on early');
    await action('Start private check').click();
    await expect(action('Pause')).toBeVisible();
    await action('Close').click();
    await expect(card).toContainText('On');
    await expect(choose).toHaveCount(0);
    f.at(start+7200000);
    f.service.tick(()=>false);
    expect(f.service.status().monitors?.entries).toMatchObject([{state:'ended',notices:[{items:['Follow up on early']}]}]);
    expect(f.work.listTasks()).toHaveLength(1);
  } finally {db.close();}
});

test('an old calendar page cannot replace the meeting selected on a different day',async({page})=>{
  const db=new Database(':memory:');
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  let pending=false;
  try {
    const event={slug:'work',record_id:'first'};
    const f=await desk(page,db,undefined,{calendars:{slugs:['work','home'],list:async({slug,calendar_window})=>{
      const start_at=calendar_window!.from+15*3600000;
      if (slug==='work') { pending=true; await wait; }
      const summary=slug==='work'?'Stale meeting':'Other meeting';
      return {records:[{record_id:slug==='work'?'obsolete':'first',hot_fields:{summary,start_at,end_at:start_at+3600000,status:'confirmed',is_all_day:false}}]};
    }},meeting:ref=>{
      expect(ref).toEqual({slug:'home',record_id:'first'});
      return {identity:'home',title:'Other meeting',start:Date.parse('2026-12-16T15:00-08:00'),
        end:Date.parse('2026-12-16T16:00-08:00'),cancelled:true};
    }});
    await f.append('request','user','Check after this meeting.');
    await f.append('answer','assistant','Review the meeting.');
    f.service.fromAnswer(session_id,'answer',{scope:'meeting',minutes:10},[],[],'request',[event]);
    await f.open();
    await page.getByRole('button',{name:'Choose a different meeting'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect.poll(()=>pending).toBe(true);
    await form.getByRole('combobox',{name:'Calendar'}).selectOption('home');
    await form.getByRole('radio',{name:/Other meeting/}).check();
    await form.getByLabel(/Date in/).fill('2026-12-16');
    await expect(form.getByRole('radio')).not.toBeChecked();
    await form.getByRole('radio').check();
    release();
    await form.getByRole('button',{name:'Review new meeting'}).click();
    await expect(form.getByRole('alert')).toContainText('confirmed meeting');
    await expect(form.getByRole('radio',{name:/Other meeting/})).toBeChecked();
    await expect(form).not.toContainText('Stale meeting');
    expect(f.service.status().starts[0]?.monitor?.event).toEqual(event);
    expect(f.service.status().monitors?.entries).toEqual([]);
  } finally {release();db.close();}
});

test('rehearses a saved Chat review after reload, refuses stale data and refreshes only after an owner choice', async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Every Friday at nine show my open commitments.',{scope:'commitments',timing:friday});
    await f.open();
    const card=page.locator('.chat-flow');
    const form=page.locator('.private-checks dialog[open]');
    const action=(name:string)=>form.getByRole('button',{name,exact:true});
    await card.getByRole('button',{name:'My open commitments'}).click();
    await action('Review').click();
    await expect(action('Try it')).toBeVisible();
    await expect(action('Refresh review')).toBeHidden();
    const prior=f.service.status().monitors!.entries[0]!;
    await f.open('reload');
    await card.getByRole('button',{name:'Try it'}).click();
    const sample=form.getByRole('status');
    await expect(sample).toContainText('Bring the samples');
    expect(f.service.status().monitors?.entries[0]).toEqual(prior);
    f.work.writeCommitment({source_id:'recued.commitment',statement:'Reply <team> & confirm',direction:'inbound',
      derivation:'user_declared'},Date.parse('2026-12-15T10:01:00-08:00'));
    await action('Try it').click();
    await expect(form.getByRole('alert')).toContainText('changed');
    await expect(form.locator('[data-flow-sample]')).toBeEmpty();
    expect(f.service.status().monitors?.entries[0]).toEqual(prior);
    await action('Refresh review').click();
    await expect(form).toContainText('Review refreshed');
    await expect(form).toContainText('Currently 2 pending');
    expect(()=>f.service.monitor({action:'activate',id:prior.id,revision:prior.revision})).toThrow();
    await action('Try it').click();
    await expect(sample).toContainText('Waiting on someone · Reply <team> & confirm');
    const items=await sample.getByRole('listitem').allTextContents();
    const reviewed=f.service.status().monitors!.entries[0]!;
    expect(reviewed).toMatchObject({id:prior.id,revision:prior.revision+1,state:'review',notices:[],next_at:prior.next_at});
    await action('Start private check').click();
    await expect(action('Pause')).toBeVisible();
    await expect(action('Try it')).toHaveCount(0);
    f.at(reviewed.next_at!);
    f.service.tick(()=>false);
    expect(f.service.status().monitors!.entries[0]!.notices[0]!.items).toEqual(items);
  } finally { db.close(); }
});

test('a request to track a reply opens the existing watch without offering a new draft',async({page})=>{
  const db=new Database(':memory:');
  const mail=createMailFollowUpFixture(()=> 'paired-phone');
  try {
    const f=await desk(page,db,mail);
    const watch=await mail.service.start(mail.request(),'paired-phone');
    await f.propose('Watch this conversation for replies.',{scope:'draft_on_no_reply',existingOnly:true});
    await f.open();
    const flow=page.locator('.chat-flow');
    await expect(flow).toContainText('Existing watch');
    await expect(flow).not.toContainText('draft',{ignoreCase:true});
    await flow.getByRole('button',{name:'View reply watch'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await expect(form.getByRole('link',{name:'Open current watch'})).toHaveAttribute('href','#mail/reply-watch/'+watch.id);
    await expect(form.locator('[name=recipient]')).toHaveCount(0);
    expect((await mail.service.list()).watches.map(w=>w.id)).toEqual([watch.id]);
    expect(mail.draftCount()).toBe(0);
  } finally {mail.dispose();db.close();}
});

test('an inline mail rehearsal uses exactly the selected recipient and never starts a watch',async ({page})=>{
  const db=new Database(':memory:');
  const mail=createMailFollowUpFixture(()=> 'paired-phone');
  try {
    const f=await desk(page,db,mail);
    await f.propose('Draft a follow-up if no reply by Thursday afternoon.',{
      scope:'draft_on_no_reply',timing:{kind:'once',date:'2026-12-17',time:'16:00'}});
    await f.open();
    await page.locator('.chat-flow').getByRole('button',{name:'Review draft-only watch'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await form.locator('[name=recipient]').selectOption('alex@example.test');
    await form.getByRole('button',{name:'Try it'}).click();
    await expect(form.getByRole('status')).toContainText('No newer messages');
    await expect(form.getByRole('status')).toContainText('alex@example.test');
    await expect(form.getByRole('status')).not.toContainText('copy@example.test');
    await form.locator('input[name=time]').fill('17:00');
    await expect(form.locator('[data-flow-sample]')).toBeEmpty();
    mail.add();
    await form.getByRole('button',{name:'Try it'}).click();
    await expect(form.getByRole('alert')).toContainText('newer messages');
    await expect(form.locator('[data-flow-sample]')).toBeEmpty();
    await form.getByRole('button',{name:'Close'}).click();
    expect((await mail.service.list()).watches).toEqual([]);
    expect(mail.draftCount()).toBe(0);
  } finally {mail.dispose();db.close();}
});

test('an earlier recipient’s delayed rehearsal stays out of a changed reply watch',async({page})=>{
  const db=new Database(':memory:');
  const mail=createMailFollowUpFixture(()=> 'paired-phone');
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let waiting=false;
  try {
    const f=await desk(page,db,mail,{holdSample:async()=>{waiting=true;await gate;}});
    await f.propose('Draft a follow-up if no reply by Thursday afternoon.',{
      scope:'draft_on_no_reply',timing:{kind:'once',date:'2026-12-17',time:'16:00'}});
    await f.open();
    await page.locator('.chat-flow').getByRole('button',{name:'Review draft-only watch'}).click();
    const form=page.locator('.private-checks dialog[open]');
    const recipient=form.locator('[name=recipient]');
    await recipient.selectOption('alex@example.test');
    const run=form.getByRole('button',{name:'Try it'});
    await run.click();
    await expect.poll(()=>waiting).toBe(true);
    await recipient.selectOption('copy@example.test');
    release();
    await expect(run).toBeEnabled();
    await expect(form.locator('[data-flow-sample]')).toBeEmpty();
    await run.click();
    await expect(form.getByRole('status')).toContainText('copy@example.test');
    await expect(form.getByRole('status')).not.toContainText('alex@example.test');
    expect((await mail.service.list()).watches).toEqual([]);
    expect(mail.draftCount()).toBe(0);
  } finally {release();mail.dispose();db.close();}
});

test('an older paired server labels the illustrative example and never claims it read the commitments',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db,undefined,{legacy:true});
    await f.propose('Show my open commitments every Friday.',{scope:'commitments',timing:friday});
    await f.open();
    await page.locator('.chat-flow').getByRole('button',{name:'My open commitments'}).click();
    const form=page.locator('.private-checks dialog[open]');
    await form.getByRole('button',{name:'Review',exact:true}).click();
    await expect(form.getByRole('button',{name:'Try it'})).toHaveCount(0);
    await form.getByRole('button',{name:'See example'}).click();
    await expect(form.getByRole('status')).toContainText('Example only');
    await expect(form.getByRole('status')).not.toContainText('Bring the samples');
    expect(f.service.status().monitors!.entries[0]).toMatchObject({state:'review',notices:[]});
  } finally {db.close();}
});

test('a Friday request asks only for time and an explicit correction keeps one draft through approval',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    const instruction='Every Friday show my open tasks.';
    const prior=await f.propose(instruction,parseChatProposal({instruction,scope:'open',timing:{kind:'weekly',weekday:5}},instruction)!);
    await f.open();
    const card=page.locator('.chat-flow:visible').last();
    const action=(name:string)=>card.getByRole('button',{name,exact:true});
    await expect(card).toContainText('Every Friday');
    await expect(card.locator('[data-create-question]')).toContainText('What time');
    await expect(action('Review check')).toHaveCount(0);
    await expect(action('9 am')).toBeInViewport();
    await action('9 am').click();
    await expect(card).toContainText('Every Friday at 09:00');
    await f.open('reload');
    await expect(card).toContainText('Ready for review');
    await expect(card.locator('.flow-changes')).toHaveCount(0);
    await action('Result').click();
    await expect(card.getByRole('status')).toContainText('Order <samples> & supplies');
    // Opening history redraws this same answer. A fresh status read,
    // on the other hand, invalidates its private sample.
    if (await page.evaluate(()=>matchMedia('(max-width:820px)').matches)) {
      await page.getByRole('button',{name:'Chats',exact:true}).click();
      await page.getByRole('button',{name:'Back to chat',exact:true}).click();
    } else {
      // History is already visible next to the conversation on desktop.
      const filters=page.getByRole('button',{name:'Filters',exact:true});
      await filters.click();
      await filters.click();
    }
    await expect(card.getByRole('status')).toContainText('Order <samples> & supplies');
    const reads=f.statusReads();
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect.poll(()=>f.statusReads()).toBeGreaterThan(reads);
    await expect(card.locator('[data-flow-sample]')).toBeEmpty();
    await action('Review check').click();
    const editor=page.locator('.chat-flow-editor[open]');
    await expect(editor).toContainText('All open Recued tasks');
    const first=f.service.status().reviews[0]!;
    await editor.getByRole('button',{name:'Change in Chat'}).click();
    await expect(page.locator('['+CHAT_INPUT+']')).toBeFocused();
    await f.propose('Make it 10:30, only tasks due that week.',{scope:'due_week',incomplete:{time:'10:30'}},prior);
    await f.open('reload');
    await expect(card).toContainText('Update the earlier draft');
    await expect(page.locator('.chat-flow:visible')).toHaveCount(1);
    await expect(card.locator('.flow-changes')).toContainText('09:00 → 10:30');
    await expect(action('Choose tasks and time')).toHaveCount(0);
    await action('Update draft').click();
    await expect(card).toContainText('Every Friday at 10:30');
    await expect(card).toContainText('due that week');
    expect(()=>f.service.activate({id:first.id,revision:first.revision})).toThrow();
    expect(f.service.status()).toMatchObject({reviews:[],jobs:[]});
    expect(f.service.status().starts).toHaveLength(1);
    await action('Review check').click();
    await expect(editor).toContainText('10:30');
    await editor.getByRole('button',{name:'Turn on'}).click();
    await expect(editor).toContainText('Task check saved');
    expect(f.service.status().jobs).toMatchObject([{request:{scope:{kind:'due_week'},timing:{...friday,time:'10:30'}}}]);
  } finally {db.close();}
});

test('a private task draft pins the chosen calendar dates, shows them in review and preserves them during an edit',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Check open tasks each Friday at nine except holidays.',{scope:'open',incomplete:{...friday,choose_dates:true}});
    await f.open();
    const card=page.locator('.chat-flow');
    const action=(name:string)=>card.getByRole('button',{name,exact:true});
    await action('Apply dates').click();
    await expect(card.locator('[data-create-question]')).toContainText('Choose the dates');
    await action('Choose calendar').click();
    await card.getByRole('button',{name:/Copy dates from Winter holidays/}).click();
    const before=f.statusReads();
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect.poll(()=>f.statusReads()).toBeGreaterThan(before);
    await expect(card.locator('[name=skips]')).toHaveValue('2026-12-18, 2026-12-25');
    await action('Apply dates').click();
    await expect(card).toContainText('Skip 2026-12-18, 2026-12-25');
    await action('When').click();
    await action('Time').click();
    await action('Other time').click();
    await card.locator('[name=draft-time]').fill('12:45');
    await action('Use time').click();
    await expect(card).toContainText('12:45');
    await action('Check').click();
    await action('Select tasks').click();
    const editor=page.locator('.chat-flow-editor[open]');
    await editor.getByLabel('Order <samples> & supplies').check();
    await editor.getByRole('button',{name:'Use selected tasks'}).click();
    await expect(card).toContainText('Only the selected tasks');
    await action('Review check').click();
    await expect(editor).toContainText('Skip these dates');
    await editor.getByRole('button',{name:'Edit',exact:true}).click();
    await editor.locator('[name=time]').fill('13:15');
    await editor.getByRole('button',{name:'Review check'}).click();
    await expect(editor).toContainText('13:15');
    expect(f.service.status().reviews).toMatchObject([{request:{timing:{...friday,time:'13:15',skip_dates:['2026-12-18','2026-12-25']}},
      next_at:Date.parse('2027-01-01T13:15-08:00')}]);
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    await page.locator('[data-private-checks]').getByRole('button',{name:'Review',exact:true}).click();
    const dialog=page.locator('dialog.private-review[open]');
    await dialog.locator('[name=language]').selectOption('es');
    await expect(dialog).toContainText('Omitir estas fechas');
    await dialog.getByRole('button',{name:'Editar',exact:true}).click();
    await dialog.locator('[name=time]').fill('14:00');
    await dialog.getByRole('button',{name:'Review check'}).click();
    await expect(dialog).toContainText('14:00');
    expect(f.service.status().reviews).toMatchObject([{request:{timing:{...friday,time:'14:00',skip_dates:['2026-12-18','2026-12-25']}},
      next_at:Date.parse('2027-01-01T14:00-08:00')}]);
    expect(f.service.status().jobs).toHaveLength(0);
  } finally {db.close();}
});

test('a commitments draft asks only missing details and links to a reusable preview without starting work',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Set up a check of my open commitments.',{scope:'commitments'});
    await f.open();
    const card=page.locator('.chat-flow');
    await card.getByRole('button',{name:'My open commitments'}).click();
    const editor=page.locator('.chat-flow-editor[open]');
    await expect(editor.locator('[name=time]')).toBeHidden();
    await editor.getByRole('button',{name:'Weekly',exact:true}).click();
    await editor.locator('[name=weekday]').selectOption('5');
    await editor.getByRole('button',{name:'Noon'}).click();
    await expect(editor.locator('[name=time]')).toHaveValue('12:00');
    await editor.getByRole('button',{name:'Close'}).click();
    await card.getByRole('link',{name:/Preview playbook/}).click();
    await expect(page.getByText('Template preview',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Use this template'})).toBeVisible();
    expect(f.service.status().monitors?.entries).toEqual([]);
    expect(f.service.status().jobs).toEqual([]);
  } finally {db.close();}
});

test('a second independent request keeps the first draft and never inherits its clock',async({page})=>{
  const db=new Database(':memory:');
  try {
    const f=await desk(page,db);
    await f.propose('Show all open tasks every Friday at nine.',draft);
    await f.propose('Set up a check for tasks due this week.',{scope:'due_week'});
    await f.open();
    const card=page.locator('.chat-flow').last();
    await card.getByRole('button',{name:'Separate check'}).click();
    await expect(card.locator('[data-create-question]')).toContainText('How often?');
    await expect(card).not.toContainText('Friday');
    await card.getByRole('button',{name:'Weekly',exact:true}).click();
    await card.getByRole('button',{name:'Thursday',exact:true}).click();
    await card.getByRole('button',{name:'5 pm'}).click();
    await expect(card).toContainText('Every Thursday at 17:00');
    expect(f.service.status().starts.map(s=>s.timing)).toEqual(expect.arrayContaining([friday,{kind:'weekly',weekday:4,time:'17:00'}]));
    expect(f.service.status().reviews).toHaveLength(0);
    expect(f.service.status().jobs).toHaveLength(0);
  } finally {db.close();}
});
