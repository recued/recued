import { afterEach, expect, it, vi } from 'vitest';
import { growthFollowLimit, type GrowthFollowChange, type GrowthProfile, type GrowthResult } from '@recued/contracts';
import { cleanUp, fixture, start, zone } from '../../__tests__/fixtures/automation-requests.js';
import { createGrowth } from '../growth.js';
import { growthBooks, original } from '../growth-books.js';
import type { GrowthBook } from '../growth-checks.js';
import { change, present } from '../growth-follow.js';
import { recordResult, reports } from '../growth-results.js';
import { workInput } from '../growth-work.js';

afterEach(cleanUp);
const proof={url:'https://bakery.example/guide',fact:'There is a checklist.'};
const profile:GrowthProfile={
  business:'Bakery',website:'https://bakery.example',audience:'Bakers',voice:'Plain',topics:['baking'],
  review:{goal:'conversations',capacity:3,success:{kind:'reply',target:2}},channels:['reply'],competitors:[],
  evidence:[proof],sources:['dev'],model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone,
  responses:false,plan:false,performance:false,
};
const save={kind:'save' as const,work:'post',question:'Do I chill the dough?',next:'Check with the night baker.',date:'2026-12-16'};
const midnight=Date.parse('2026-12-16T00:00:00-08:00');
function review() {
  const url='https://community.example/baking';
  const book:GrowthBook={profile,mode:'manual',revision:0,binding:4,usage:{day:'2026-12-15',calls:0,tokens:0},
    cases:[{id:'find',title:'Baking overnight?',url,excerpt:'',source:'owner',score:1,reasons:[],
      opened:start,drafts:[],events:[],watching:false,updates:[]}],
    next:{},history:[],seen:[],baseline:{},desk:{muted:[],blocked:[],work:[
      {id:'post',cases:['find'],kept:start,route:{url,name:'Baking club',audience:'Bakers',channel:'reply',
        format:'text',policy:'human',rules:'Human writing only',step:'Try the guide',proof}},
    ]}};
  const desk=book.desk!;
  const result=(kind:GrowthResult['kind'],corrects?:string)=>{
    recordResult(desk,profile,start,{work:'post',kind,date:'2026-12-15',note:'Reported '+kind},corrects);
    return desk.results![0]!.id;
  };
  const apply=(x:GrowthFollowChange)=>change(book,profile,start,true,x);
  const view=(at=start)=>present(book,profile,at,true);
  result('action');
  return {book,desk,apply,result,view};
}

it('keeps the next exchanges on the original post and counts only its first relevant reply',()=>{
  const {book,desk,apply,result,view}=review();
  result('unrelated');
  expect(view().items).toEqual([]);
  expect(()=>apply(save)).toThrow(/relevant reply/);
  const reply=result('reply');
  const originalReports=reports(desk,profile,start);
  desk.work[0]!.due=start+3*86400000;
  book.cases[0]!.follow_up=start+86400000;
  apply(save);
  const first=desk.follow![0]!;
  expect(first.reply).toBe(reply);
  expect(view(midnight-1).due).toBe(0);
  expect(view(midnight).due).toBe(1);
  expect(()=>apply(save)).toThrow(/correct/);
  apply({...save,corrects:first.id,date:'2026-12-15',next:'Check the temperature.'});
  expect(view().due).toBe(1);
  apply({kind:'done',id:first.id,work:'post'});
  expect(view().due).toBe(0);
  apply({...save,question:'Does the flour matter?'});
  apply({...save,corrects:first.id,date:'2026-12-15',next:'Checked with the baker.'});
  expect(desk.follow).toMatchObject([{question:'Does the flour matter?',reply},{id:first.id,done:start,next:'Checked with the baker.'}]);
  expect(view(midnight).items[0]?.open).toBe(desk.follow![0]!.id);
  expect(desk.work).toHaveLength(1);
  expect(desk.work[0]!.due).toBe(start+3*86400000);
  expect(book.cases[0]!.follow_up).toBe(start+86400000);
  expect(reports(desk,profile,start)).toEqual(originalReports);
  expect(originalReports.progress?.count).toBe(1);
  expect(JSON.stringify(workInput(book,profile,desk.work[0]!))).not.toContain('flour');
});

it('withdraws the reminder when the first reply is corrected to an ad and never transfers it to another reply',()=>{
  const {desk,apply,result,view}=review();
  const reply=result('reply');
  apply(save);
  result('unrelated');
  expect(view(midnight).due).toBe(1);
  result('unrelated',reply);
  expect(view(midnight)).toEqual({due:0,items:[{work:'post'}]});
  expect(reports(desk,profile,start).progress?.count).toBe(0);
  const replacement=result('reply');
  expect(view(midnight)).toEqual({due:0,items:[{work:'post',reply:replacement}]});
  expect(()=>apply({...save,corrects:desk.follow![0]!.id})).toThrow();
});

it('keeps the same conversation if a hand-written post has two replies logged on the same day',()=>{
  const {desk,apply,result,view}=review();
  const first=result('reply');
  apply(save);
  result('reply');
  expect(view(midnight).items).toEqual([{work:'post',reply:first,open:desk.follow![0]!.id,due:true}]);
});

it('leaves closed, opted-out, blocked and inaccessible conversations inactive, with private notes removable',()=>{
  for(const stop of ['closed','optout','block','other campaign','permission','dismiss'] as const) {
    const {book,desk,apply,result}=review();
    result('reply');
    apply(save);
    const id=desk.follow![0]!.id;
    if(stop==='closed') desk.work[0]!.closed=start;
    if(stop==='optout') result('optout');
    if(stop==='block') desk.blocked=['community.example'];
    if(stop==='other campaign') desk.otherBlocks=[{domain:'community.example',campaign:'Team B'}];
    if(stop==='permission') book.cases[0]!.source='dev';
    if(stop==='dismiss') book.cases[0]!.dismissed=start;
    expect(present(book,profile,midnight,false),stop).toEqual({due:0,items:[{work:'post'}]});
    for(const x of [save,{...save,corrects:id}])
      expect(()=>change(book,profile,midnight,false,x),stop).toThrow();
    const before=structuredClone(desk.work);
    apply({kind:'remove',work:'post',id});
    expect(desk.follow).toEqual([]);
    expect(desk.work).toEqual(before);
  }
});

it('rejects invalid dates, cross-work edits and invented fields without partially saving',()=>{
  const {desk,apply,result}=review();
  result('reply');
  for(const patch of [{date:'2026-02-30'},{date:'2026-12-14'},{date:'2027-03-16'},{date:'2027-02-29'},
    {next:' '},{question:'a'.repeat(351)},{work:'find'},{corrects:'missing'},{done:start},{reply:'fake'}]) {
    expect(()=>apply({...save,...patch})).toThrow();
    expect(desk.follow).toBeUndefined();
  }
  apply(save);
  const id=desk.follow![0]!.id;
  expect(()=>apply({kind:'remove',work:'elsewhere',id})).toThrow();
  expect(()=>apply({kind:'done',work:'elsewhere',id})).toThrow();
  apply({kind:'done',work:'post',id});
  desk.follow=Array.from({length:growthFollowLimit},(_,i)=>({...desk.follow![0]!,id:String(i)}));
  expect(()=>apply(save)).toThrow(/room/);
});

it('keeps private notes across an encrypted reload and checks ownership, revision and campaign',async()=>{
  const f=fixture(), {book,result}=review();
  result('reply');
  const books=growthBooks(f.db,'owner',()=>f.key,()=>start);
  books.open(original).save(book);
  books.open('other').save({...review().book,profile:{...profile,campaignName:'Another'}});
  const fetch=vi.fn(async()=>{throw Error('No public reads');});
  const generate=vi.fn(async()=>{throw Error('No model calls');});
  const boot=(at=start)=>createGrowth({db:f.db,workspace:'owner',key:()=>f.key,now:()=>at,installed:()=>4,
    available:()=>true,reads:()=>false,activate:()=>false,ai:()=>false,fetch,generate});
  const service=boot(), command={action:'follow' as const,revision:book.revision,change:save};
  await expect(service.command(command,()=>{throw Error('Owner only');})).rejects.toThrow(/Owner/);
  await expect(service.command({...command,campaign:'other'})).rejects.toThrow(/relevant reply/);
  const v=await service.command(command);
  await expect(service.command(command)).rejects.toThrow(/changed/);
  expect(v.ready).toBe(0);
  const due=boot(midnight);
  const saved=await due.command({action:'get'});
  expect(saved.daily!.follow).toEqual(v.daily!.follow);
  expect(saved.daily!.follow![0]).toMatchObject({question:save.question,next:save.next});
  expect(saved.daily!.followView?.items[0]?.open).toBe(saved.daily!.follow![0]!.id);
  expect(saved.ready).toBe(1);
  const reminded=await due.command({action:'work',work:'post',revision:saved.revision,change:{kind:'remind',days:1}});
  expect(boot(midnight+86400000).summary()?.ready).toBe(1);
  const closed=await due.command({action:'outcome',revision:reminded.revision,
    entry:{kind:'optout',work:'post',date:'2026-12-16',note:'They asked us to stop.'}});
  expect(closed.ready).toBe(0);
  expect(closed.daily!.followView?.due).toBe(0);
  await expect(due.command({...command,revision:closed.revision})).rejects.toThrow(/open contribution/);
  expect(JSON.stringify([saved.campaigns,service.summary(),f.db.prepare('SELECT * FROM automation_growth').all()])).not.toContain('night baker');
  expect((await service.command({action:'get',campaign:'other'})).daily!.follow).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});
