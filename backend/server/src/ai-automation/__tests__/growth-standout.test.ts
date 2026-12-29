import {afterEach, describe, expect, it, vi} from 'vitest';
import type {GrowthCommand, GrowthProfile, GrowthStandoutChange, GrowthStandoutInput} from '@recued/contracts';
import {cleanUp, fixture, start, zone} from '../../__tests__/fixtures/automation-requests.js';
import {createGrowth} from '../growth.js';
import {growthBooks} from '../growth-books.js';
import type {GrowthBook} from '../growth-checks.js';
import {sortInput} from '../growth-sorting.js';
import {change, present} from '../growth-standout.js';

afterEach(cleanUp);
const profile:GrowthProfile={
  business:'Test kitchen', website:'https://kitchen.example.org', audience:'Home bakers', voice:'Plain English',
  topics:['steam'], competitors:[], sources:['hn'], channels:['article'],
  evidence:[{fact:'We test ovens.',url:'https://kitchen.example.org/tests'}],
  model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone,responses:false,plan:false,performance:false,
  review:{goal:'conversations',capacity:2},
};
const input:GrowthStandoutInput={
  url:'https://x.com/Loaf/status/1234567890123456789?s=42',publisher:'@Loaf',metric:'replies',
  ageHours:24,count:40,prior:[8,9,8,4,200],lesson:'Start with the cost of a wasted batch.',
};
const save=(overrides:Partial<GrowthStandoutInput>={},id?:string):GrowthStandoutChange=>({
  kind:'save',...(id && {id}),comparable:true,input:{...input,...overrides},
});
function review(){
  const book:GrowthBook={revision:1,mode:'manual',profile,next:{},cases:[],history:[],seen:[],baseline:{},
    usage:{day:'',calls:0,tokens:0},desk:{work:[],blocked:[],muted:[]}};
  return {book,apply:(x:GrowthStandoutChange)=>change(book,profile,start,false,x),
    view:()=>present(book,profile,start,false).posts};
}

describe('Compare posts',()=>{
  it('keeps each distinct post even when counts tie, and shows the median without sorting the saved observations',()=>{
    const {apply,view,book}=review();
    expect(view()).toEqual([]);
    expect(book.desk!.standout).toBeUndefined();
    apply(save());
    const [post]=view();
    expect(post).toMatchObject({median:8,lower:4,tied:0,prior:[8,9,8,4,200],publisher:'@loaf',
      url:'https://x.com/loaf/status/1234567890123456789'});
    apply(save({prior:[12,1,20,11,2,1],count:11},post!.id));
    expect(view()).toEqual([expect.objectContaining({id:post!.id,median:6.5,lower:3,tied:1})]);
    apply(save({prior:[0,0,0,0,0],count:0},post!.id));
    expect(view()[0]).toMatchObject({median:0,lower:0,tied:5});
    apply({kind:'remove',id:post!.id});
    expect(view()).toEqual([]);
    expect(()=>apply(save({},post!.id))).toThrow();
  });

  it('refuses mixed or incomplete evidence instead of treating a blank as zero or counting a partial sample',()=>{
    const {apply,book}=review();
    for(const invalid of [
      {ageHours:0},{ageHours:12.5},{count:null},{count:-1},{count:NaN},{count:Number.MAX_SAFE_INTEGER},
      {metric:'impressions'},{prior:[1,2,3,4]},{prior:Array(31).fill(1)},{prior:[1,2,3,4,null]},
      {prior:[1,2,3,4,-1]},{prior:[1,2,3,4,'4']},{prior:[1,2,3,4,1.5]},{prior:[1,2,3,4,{count:1,metric:'likes'}]},
      {publisher:'@loaf2'},{ageHours:24,priorAge:3},{priorPublisher:'@other'},{priorMetric:'views'},
      {lesson:'a'.repeat(501)},{median:10},
    ]) expect(()=>apply(save(invalid as Partial<GrowthStandoutInput>))).toThrow();
    expect(()=>apply({...save(),comparable:false} as unknown as GrowthStandoutChange)).toThrow();
    expect(book.desk!.standout).toBeUndefined();
  });

  it('recognizes a repeated post across X share links, including a different claimed account, without rounding large IDs',()=>{
    const {apply,view}=review();
    apply(save({publisher:''}));
    for(const url of ['https://mobile.twitter.com/LOAF/status/1234567890123456789/photo/1',
      'https://x.com/other/status/1234567890123456789','https://www.x.com/loaf/status/1234567890123456789/'])
      expect(()=>apply(save({url,publisher:''}))).toThrow(/already/);
    apply(save({url:'https://x.com/loaf/status/1234567890123456790'}));
    expect(view()).toHaveLength(2);
    expect(()=>apply(save({},view()[0]!.id))).toThrow(/already/);
  });

  it('requires a public post and an explicit publisher when the URL does not supply the account',()=>{
    const {apply,view}=review();
    for(const url of ['http://example.org/1','https://localhost/post','https://127.0.0.1/p',
      'https://user@example.org/p','https://example.org/p?token=private','https://x.com/loaf','https://x.com/i/status/42'])
      expect(()=>apply(save({url}))).toThrow();
    const url='https://magazine.example.org/bread';
    expect(()=>apply(save({url,publisher:''}))).toThrow(/publisher/i);
    apply(save({url,publisher:'Bread Weekly'}));
    expect(()=>apply(save({url:url+'?utm_source=elsewhere'}))).toThrow(/already/);
    expect(view()[0]).toMatchObject({url,publisher:'Bread Weekly'});
  });

  it('keeps the sample private to the selected campaign without affecting discovery, outgoing model input or older reviews',async()=>{
    const f=fixture();
    const now=()=>start;
    const service={db:f.db,workspace:'owner',key:()=>f.key,now,installed:()=>1,
      available:()=>true,reads:()=>false,activate:()=>false,ai:()=>false,
      fetch:vi.fn(async()=>{throw Error('Unexpected public read');}),
      generate:vi.fn(async()=>{throw Error('Unexpected AI call');})};
    const boot=()=>createGrowth(service);
    const growth=boot();
    const call=(cmd:GrowthCommand)=>growth.command(cmd);
    const legacy=await call({action:'save',revision:0,profile:{...profile,review:undefined}});
    await expect(call({action:'standout',revision:legacy.revision,change:save()})).rejects.toThrow();
    const daily=await call({action:'save',revision:legacy.revision,profile});
    const before=await call({action:'capture',revision:daily.revision,title:'Bread',url:'https://example.org/steam',excerpt:'Oven tips'});
    const command:GrowthCommand={action:'standout',revision:before.revision,change:save()};
    await expect(growth.command(command,()=>{throw Error('Unpaired');})).rejects.toThrow('Unpaired');
    const added=await call(command);
    const post=added.daily!.standoutView!.posts[0]!;
    expect(post).toMatchObject({median:8,lesson:input.lesson});
    expect(added.cases).toEqual(before.cases);
    expect(added.daily?.groups).toEqual(before.daily?.groups);
    expect(added.history).toEqual(before.history);
    expect(added.usage).toEqual(before.usage);
    expect(added.ready).toBe(before.ready);
    await expect(call(command)).rejects.toThrow(/changed/);
    const restarted=await boot().command({action:'get'});
    expect(restarted.daily?.standoutView?.posts).toEqual([post]);
    expect(JSON.stringify(f.db.prepare('SELECT * FROM automation_growth').all())).not.toContain(input.lesson);
    const book=growthBooks(f.db,'owner',service.key,now).open('default').read();
    const prompt=JSON.stringify(sortInput({...profile,model:'slot_2'},book,book.cases,start));
    expect(prompt).not.toContain(input.lesson);
    expect(prompt).not.toContain(post.url);
    const other=await call({action:'save',campaign:'new',revision:0,profile:{...profile,campaignName:'Second kitchen'}});
    expect(other.daily?.standoutView?.posts).toEqual([]);
    await expect(call({action:'standout',campaign:other.campaign,revision:other.revision,change:{kind:'remove',id:post.id}}))
      .rejects.toThrow();
    await call({action:'standout',revision:added.revision,change:{kind:'remove',id:post.id}});
    expect((await boot().command({action:'get'})).daily?.standoutView?.posts).toEqual([]);
    expect(service.fetch).not.toHaveBeenCalled();
    expect(service.generate).not.toHaveBeenCalled();
  });
});
