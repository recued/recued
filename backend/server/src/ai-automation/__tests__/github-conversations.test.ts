import { afterEach, expect, it, vi } from 'vitest';
import { GITHUB_CONVERSATIONS_RECIPE, type GithubCommand, type GithubView } from '@recued/contracts';
import { cleanUp, fixture, start, zone } from '../../__tests__/fixtures/automation-requests.js';
import type { ScopedWebhookEventRead } from '../../webhook-recipe-consumer.js';
import { createAutomationRequests } from '../automation-requests.js';
import { makeAutomationRequestHandlers } from '../request-rpc-handler.js';
import { createGithubConversations } from '../github-conversations.js';

afterEach(cleanUp);
const project='bakery/oven';
const thread={id:808,number:6,title:'The oven reset',body:'Private customer question',user:{login:'pat'},
  created_at:new Date(start).toISOString()};
const opened={action:'created',discussion:thread};
const changeThread=(action:string,at:number,sender?:object)=>({action,sender,discussion:{...thread,updated_at:new Date(at).toISOString()}});
const comment=(id:number,at:number)=>({...opened,comment:{id,body:'New reply '+id,user:{login:'lee'},created_at:new Date(at).toISOString()}});
const release=(tag_name:string,at:number)=>({action:'published',release:{id:900,tag_name,published_at:new Date(at).toISOString(),draft:false}});
function setup() {
  const f=fixture();
  let now=start, installed=true, unlocked=true;
  const boot=(workspace='a')=>createGithubConversations({workspace,db:f.db,key:()=>unlocked?f.key:null,installed:()=>installed,now:()=>now});
  const service=boot();
  function deliver(type:string,payload:object,id:string,received=now,repo=1,patch:Partial<ScopedWebhookEventRead['delivery']>={}) {
    const read:ScopedWebhookEventRead={
      delivery:{profile_id:'github.webhook.v1',ingress_id:'ingress',delivery_id:id,environment:'live',received_at:received,
        decoded_content_type:'application/json',decoded_schema_id:'github.webhook.v1',transport_assurance:'authenticated',
        minimum_source_truth_policy:'delivery_payload_allowed',freshness_checked:false,...patch},
      event:{event_id:id,delivery_id:id,ingress_id:'ingress',provider_event_type:type,provider_event_id:id,provider_resource_id:null,provider_occurred_at:null},
      payload:{repository:{id:repo,full_name:project},...payload},
    };
    const scope={recipe_id:GITHUB_CONVERSATIONS_RECIPE,event_ref:id,run_id:'run-'+id};
    return service.track({read:async input=>{expect(input).toEqual(scope);return read;}},scope,project);
  }
  const automation=createAutomationRequests({db:f.db,workspace:'a',work:f.work,zone:()=>zone,key:()=>f.key,now:()=>now,
    mayRead:()=>true,allow:()=>true,github:service,owner:client=>{if(client.instance_id!=='owner')throw Error('Unpaired');}});
  const rpc=makeAutomationRequestHandlers(automation)!.handlers;
  const call=(args:GithubCommand,instance_id='owner')=>rpc['ai_automation.request.github'](args,
    {ws:null,realm:'test',instance_id,client_kind:'webclient',display_name:'Owner',connected_at:start}) as Promise<GithubView>;
  return {deliver,boot,service,automation,call,db:f.db,at:(at:number)=>{now=at;},uninstall:()=>{installed=false;},lock:()=>{unlocked=false;}};
}

it('keeps account choices private, explicit and revision checked, even after restart or uninstall',async()=>{
  const f=setup();
  const save={action:'identities',revision:0,logins:['@Oven-Team','baker','BAKER']} as const;
  await expect(f.call({...save,logins:[...save.logins]},'visitor')).rejects.toThrow('Unpaired');
  for(const logins of [['o ven'],['-baker'],['a'.repeat(40)],['a--b'],['*'],[''],['@'],Array(11).fill('chef')])
    await expect(f.call({...save,logins})).rejects.toThrow();
  const saved=await f.call({...save,logins:[...save.logins]});
  expect(saved).toMatchObject({ownLogins:['oven-team','baker'],revision:1,threads:[]});
  await expect(f.call({...save,logins:[]})).rejects.toThrow(/changed/);
  expect(f.boot().command({action:'get'}).ownLogins).toEqual(saved.ownLogins);
  expect(f.boot('b').command({action:'get'}).ownLogins).toEqual([]);
  expect(f.automation.status().github).toEqual({ready:0,total:0,installed:true});
  expect(JSON.stringify(f.db.prepare('SELECT * FROM automation_github_conversations').all())).not.toMatch(/oven-team|baker/i);
  f.uninstall();
  expect(f.service.summary()).toEqual({ready:0,total:0,installed:false});
  await f.call({action:'clear',revision:1});
  expect(f.service.summary()).toBeUndefined();
  expect(f.boot().command({action:'get'}).ownLogins).toEqual([]);
});

it('keeps a dated wait through our posts, edits and bots, then brings back the human reply without losing the date',async()=>{
  const f=setup();
  await f.call({action:'identities',revision:0,logins:['LEE']});
  await f.deliver('discussion',opened,'question');
  const {id}=(await f.call({action:'get'})).threads[0]!;
  const due=start+60_000;
  await f.call({action:'change',revision:2,id,change:{state:'waiting',due,note:'Check with Pat'}});
  await f.deliver('discussion_comment',comment(20,start+1000),'mine',start+1000);
  await f.deliver('discussion',changeThread('edited',start+2000,{login:'Pat'}),'edit',start+2000);
  await f.deliver('discussion',changeThread('reopened',start+3000,{login:'checks',type:'Bot'}),'ci',start+3000);
  const get=()=>f.boot().command({action:'get'}).threads[0]!;
  expect(get()).toMatchObject({id,state:'waiting',due,note:'Check with Pat',ready:false,actor:'bot',
    recent:[{action:'edited'},{actor:'owner',author:'lee'},{author:'pat'}]});
  expect(get().updated).toBeUndefined();
  await f.deliver('discussion_comment',{...comment(21,start+4000),sender:{login:'Lee-ann'},
    comment:{...comment(21,start+4000).comment,user:{login:'Lee-ann'},author_association:'OWNER'}},'customer',start+4000);
  expect(get()).toMatchObject({id,state:'waiting',due,ready:true,updated:start+4000,author:'Lee-ann'});
  const next=f.service.command({action:'get'});
  await f.call({action:'change',revision:next.revision,id,change:{state:'waiting',due}});
  expect(get().ready).toBe(false);
  f.at(due);
  expect(get().ready).toBe(true);
});

it('does not reopen resolved threads for edits or status changes but surfaces an external reopening or unknown reply',async()=>{
  const f=setup();
  await f.deliver('discussion',opened,'question');
  const get=()=>f.service.command({action:'get'});
  const {id}=get().threads[0]!;
  const settle=()=>f.call({action:'change',revision:get().revision,id,change:{state:'resolved'}});
  await settle();
  await f.call({action:'identities',revision:get().revision,logins:['pat']});
  for(const [index,action] of ['edited','closed','answered','reopened'].entries()){
    const at=start+1000*(index+1);
    await f.deliver('discussion',changeThread(action,at,{login:action==='reopened'?'Pat':'Jo'}),action,at);
  }
  const edit={...comment(30,start),action:'edited',sender:{login:'Jo'},
    comment:{...comment(30,start).comment,updated_at:new Date(start+5000).toISOString()}};
  await f.deliver('discussion_comment',edit,'update',start+5000);
  expect(get().threads[0]).toMatchObject({ready:false,state:'resolved',action:'comment_edited'});
  await f.deliver('discussion',changeThread('reopened',start+6000,{login:'Ana'}),'external',start+6000);
  expect(get().threads[0]).toMatchObject({ready:true,state:'needs_reply',author:'Ana'});
  await settle();
  const reply=comment(31,start+7000);
  await f.deliver('discussion_comment',{...reply,comment:{...reply.comment,user:null}},'unknown',start+7000);
  expect(get().threads[0]).toMatchObject({ready:true,state:'needs_reply',actor:'unknown',author:''});
});

it('keeps a quiet first event available without asking for a reply, then protects a pending incoming message from bot chatter',async()=>{
  const f=setup();
  await f.call({action:'identities',revision:0,logins:['pat']});
  await f.deliver('issues',{action:'opened',issue:thread},'ours');
  const get=()=>f.boot().command({action:'get'}).threads[0]!;
  expect(get()).toMatchObject({kind:'issue',author:'pat',actor:'owner',ready:false,history:[]});
  const reply=comment(91,start+1000).comment;
  await f.deliver('issue_comment',{action:'created',issue:thread,comment:reply},'reply',start+1000);
  for(let i=2;i<=7;i++){
    const at=start+i*1000;
    await f.deliver('issue_comment',{issue:thread,action:'created',
      comment:{...comment(i,at).comment,user:{login:'checks[bot]'}}},'checks-'+i,at);
  }
  expect(get()).toMatchObject({actor:'bot',ready:true,updated:start+1000,state:'needs_reply'});
  expect(get().recent).toHaveLength(4);
  expect(get().recent?.find(m=>m.forReview)).toMatchObject({author:'lee',commentId:91,excerpt:reply.body});
  await f.deliver('issue_comment',{issue:{...thread,updated_at:new Date(start+8000).toISOString()},action:'deleted',
    sender:{login:'pat'},comment:reply},'removed',start+8000);
  expect(JSON.stringify(get())).not.toContain(reply.body);
});

it('surfaces a delayed reply behind a newer bot message and never revives it after the owner resolves it',async()=>{
  const f=setup();
  await f.deliver('discussion',opened,'question');
  const get=()=>f.service.command({action:'get'});
  const id=get().threads[0]!.id;
  const settle=()=>f.call({action:'change',id,revision:get().revision,change:{state:'resolved'}});
  f.at(start+1000);
  await settle();
  const delivery=comment(35,start+3000);
  await f.deliver('discussion_comment',{...delivery,comment:{...delivery.comment,user:{login:'build',type:'Bot'}}},
    'build',start+3000);
  const reply=comment(34,start+2000);
  await f.deliver('discussion_comment',reply,'delayed',start+4000);
  expect(get().threads[0]).toMatchObject({ready:true,author:'build',updated:start+4000,
    recent:[{forReview:true,commentId:34},{author:'pat'}]});
  f.at(start+5000);
  await settle();
  await f.deliver('discussion_comment',reply,'same-reply',start+6000);
  await f.deliver('discussion_comment',comment(33,start+500),'older',start+6000);
  expect(get().threads[0]).toMatchObject({ready:false,state:'resolved'});
  expect(get().threads[0]?.recent?.some(m=>m.forReview)).toBe(false);
});

it('keeps a dated promise through an unattributed reopening and wakes for an exact automated release',async()=>{
  const f=setup();
  await f.deliver('discussion',opened,'question');
  const get=()=>f.service.command({action:'get'});
  const id=get().threads[0]!.id;
  const change=(promise:{tag:string}|{due:number})=>f.call({action:'change',revision:get().revision,id,
    change:{state:'promised',note:'Report back',...promise}});
  const due=start+30_000;
  await change({due});
  await f.deliver('discussion',changeThread('unanswered',start+2000),'unanswered',start+2000);
  expect(get().threads[0]).toMatchObject({ready:true,actor:'unknown',state:'promised',due,note:'Report back'});
  f.at(start+3000);
  await change({tag:'Release-2'});
  const bot={login:'shipper',type:'Bot'};
  await f.deliver('release',{...release('release-2',start+4000),sender:bot},'lower',start+4000);
  expect(get().threads[0]?.ready).toBe(false);
  await f.deliver('release',{...release('Release-2',start+5000),sender:bot},'ship',start+5000);
  await f.deliver('discussion',changeThread('closed',start+6000,bot),'closed',start+6000);
  expect(get().threads[0]).toMatchObject({state:'promised',ready:true,tag:'Release-2',released:start+5000});
  expect(get().threads[0]?.updated).toBeUndefined();
});

it('keeps the promise across comments, restarts, old deliveries and other releases, then asks for the exact tag once',async()=>{
  const f=setup();
  await f.deliver('discussion',opened,'question');
  const {id}=(await f.call({action:'get'})).threads[0]!;
  f.at(start+1000);
  await f.call({action:'change',revision:1,id,change:{state:'promised',tag:'v2.1',note:'Check the fix with Pat'}});
  await f.deliver('discussion',opened,'question');
  await f.deliver('discussion',opened,'duplicate');
  for(const [tag,repo,at] of [['v2.10',1,start+2000],['v2.1',2,start+2000],['v2.1',1,start]] as const)
    await f.deliver('release',release(tag,at),tag+repo+at,start+2000,repo);
  expect(f.boot().summary()).toEqual({ready:0,total:1,installed:true});
  f.at(start+3000);
  await f.deliver('discussion_comment',comment(8,start+3000),'reply');
  await f.deliver('discussion_comment',comment(7,start+1000),'late');
  await expect(f.call({action:'change',id,revision:2,change:{state:'resolved'}})).rejects.toThrow(/changed/);
  expect(f.automation.status().github).toMatchObject({ready:1,total:1});
  expect(f.boot().command({action:'get'})).toMatchObject({revision:3,threads:[
    {id,state:'promised',author:'lee',updated:start+3000,note:'Check the fix with Pat',recent:[{author:'pat'}]},
  ]});
  f.at(start+4000);
  await f.deliver('release',release('v2.1',start+4000),'ship');
  expect(f.boot().command({action:'get'}).threads[0]).toMatchObject({released:start+4000,ready:true,state:'promised'});
  await f.call({action:'change',id,revision:4,change:{state:'resolved',note:'Pat confirmed it'}});
  await f.deliver('release',release('v2.1',start+4000),'ship');
  await f.deliver('discussion_comment',comment(8,start+3000),'same-comment');
  expect(f.service.summary()?.ready).toBe(0);
  await f.deliver('discussion_comment',comment(9,start+5000),'another',start+5000);
  expect(f.service.command({action:'get'}).threads[0]).toMatchObject({state:'needs_reply',ready:true,history:[{state:'resolved'},{state:'promised'}]});
});

it('keeps an exact release reminder across note edits before and after a held delivery',async()=>{
  const f=setup();
  await f.deliver('discussion',opened,'question');
  const {id}=(await f.call({action:'get'})).threads[0]!;
  const promise=(revision:number,tag:string,note:string)=>f.call({
    action:'change',id,revision,change:{state:'promised',tag,note},
  });
  await promise(1,'v1','Try it again');
  f.at(start+3000);
  await promise(2,'v1','Check export with Pat');
  await f.deliver('release',release('v1',start+1000),'ship',start+2000);
  expect(f.boot().summary()?.ready).toBe(1);
  const edited=await promise(4,'v1','Check export with Pat and Lee');
  expect(edited.threads[0]).toMatchObject({ready:true,released:start+1000});
  const moved=await promise(5,'v2','Check after the next release');
  expect(moved.threads[0]?.ready).toBe(false);
  expect(moved.threads[0]?.released).toBeUndefined();
});

it('checks scope, owner, revision and dates, hides private text and prevents cleared data from reappearing on retry',async()=>{
  const f=setup();
  await expect(f.call({action:'get'},'visitor')).rejects.toThrow('Unpaired');
  await expect(f.deliver('discussion',opened,'test',start,1,{environment:'test'})).rejects.toThrow(/authorized/);
  await expect(f.deliver('discussion',opened,'wrong',start,1,{ingress_id:'other'})).rejects.toThrow(/authorized/);
  await f.deliver('discussion',{...opened,repository:{id:1,full_name:'other/oven'}},'other');
  expect(f.service.summary()?.total).toBe(0);
  await f.deliver('discussion',opened,'one');
  expect(f.boot('different').summary()?.total).toBe(0);
  const view=await f.call({action:'get'});
  const change={action:'change',revision:view.revision,id:view.threads[0]!.id} as const;
  for(const choice of [{state:'promised',note:'x'}, {state:'promised',tag:'v1'}, {state:'promised',tag:'v1',note:'x',due:start+1000},
    {state:'waiting',due:start},{state:'resolved',tag:'x'},{state:'waiting',extra:true}] as const)
    await expect(f.call({...change,change:choice})).rejects.toThrow();
  await f.call({...change,change:{state:'waiting',due:start+5000,note:'Check in with Pat'}});
  expect(f.service.summary()?.ready).toBe(0);
  f.at(start+5000);
  expect(f.service.summary()?.ready).toBe(1);
  const stored=JSON.stringify(f.db.prepare('SELECT * FROM automation_github_conversations').all());
  expect(stored).not.toMatch(/Private customer|Check in|bakery|oven/);
  await f.call({action:'clear',revision:2});
  await f.deliver('discussion',opened,'one',start);
  expect(f.boot().summary()?.total).toBe(0);
  const read=vi.fn();
  f.uninstall();
  await expect(f.service.track({read},{event_ref:'e',recipe_id:GITHUB_CONVERSATIONS_RECIPE,run_id:'r'},project)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  f.lock();
  expect(f.service.summary()).toBeUndefined();
  await expect(f.call({action:'get'})).rejects.toThrow();
});
