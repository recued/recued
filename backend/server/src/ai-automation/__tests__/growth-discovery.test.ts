import { afterEach, expect, it, vi } from 'vitest';
import type { GrowthDecision, GrowthProfile, GrowthView } from '@recued/contracts';
import { cleanUp, fixture, start, zone } from '../../__tests__/fixtures/automation-requests.js';
import { createGrowth, type GrowthDeps } from '../growth.js';

afterEach(cleanUp);

const settings:GrowthProfile={
  business:'Bakery',website:'https://example.org',audience:'Bakers',voice:'Plain English',
  topics:['baking'],competitors:[],sources:['hn'],channels:['article'],review:{goal:'conversations',capacity:2},
  evidence:[{fact:'Bread lessons',url:'https://example.org/bread'}],
  model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone,responses:false,plan:false,performance:false,
};
const question=(n:number,title='Baking sourdough')=>({objectID:String(n),title,created_at:new Date(start).toISOString()});

async function discovery(fetch:GrowthDeps['fetch'],options:Partial<GrowthProfile>={}) {
  const f=fixture();
  const {command}=createGrowth({db:f.db,workspace:'owner',key:()=>f.key,installed:()=>5,now:()=>start,available:()=>true,
    supportsGithub:()=>true,supportsGithubComments:()=>true,supportsFeeds:()=>true,
    reads:()=>true,activate:()=>true,ai:()=>false,fetch,generate:async()=>{throw Error('No AI');}});
  const saved=await command({action:'save',revision:0,profile:{...settings,...options}});
  const run=(v:GrowthView)=>command({action:'run',check:'discover',revision:v.revision});
  const choose=(v:GrowthView,decision:GrowthDecision)=>command({action:'choose',revision:v.revision,decision});
  return {view:await run(saved),run,choose,command};
}

it('counts unique links before the queue limit, keeps rule evidence and replaces only the latest search details',async()=>{
  const fetch=vi.fn(async()=>({hits:[...Array.from({length:7},(_,i)=>({...question(i+1),points:0,num_comments:3})),
    {...question(8,'Baking course promotion'),points:-1,num_comments:'12',private_field:'discard'},
    question(9,'Football scores'),{objectID:'invalid'}]}));
  const {view,run,command}=await discovery(fetch,{topics:['baking','sourdough'],
    criteria:{keywords:[{mode:'exclude',text:'promotion'}]}});
  expect(fetch).toHaveBeenCalledTimes(2);
  const {counts,items}=view.history[0]!.discovery!;
  expect(counts).toMatchObject([{source:'hn',requests:2,found:9,filtered:2,qualified:7,added:5,seen:0,pending:0,kept:0}]);
  expect(items).toHaveLength(9);
  expect(items!.filter(c=>c.status==='qualified'&&!c.id)).toHaveLength(2);
  expect(view.cases).toHaveLength(5);
  expect(view.cases[0]).toMatchObject({engagement:{points:0,comments:3},checks:expect.arrayContaining([expect.stringMatching(/promotion/)])});
  const ad=items!.find(c=>c.title.includes('promotion'))!;
  expect(ad.why).toMatch(/Excluded.*promotion/);
  expect(ad.engagement).toBeUndefined();
  expect(JSON.stringify(items)).not.toContain('discard');
  const check=await command({action:'run',revision:view.revision,check:'performance'});
  expect(check.history[1]!.discovery?.items).toHaveLength(9);
  const again=await run(check);
  expect(again.history[0]!.discovery?.counts).toMatchObject([{found:9,seen:5,qualified:2,added:2}]);
  expect(again.history[2]!.discovery).toEqual({counts});
});

it('updates the original source counts for the whole kept group, with a separate history of reversible decisions',async()=>{
  const {view,choose,run}=await discovery(async source=>source==='hn'?{hits:[question(1)]}:
    [{id:2,url:'https://dev.to/author/bread',title:'Baking sourdough',comments_count:0,public_reactions_count:12}],{sources:['hn','dev']});
  const id=view.cases[0]!.id;
  const rejected=await choose(view,{kind:'reject',id,reason:'commercial'});
  const undone=await choose(rejected,{kind:'undo',id});
  const kept=await choose(undone,{kind:'keep',id});
  expect(kept.history[0]!.discovery?.counts).toMatchObject([{source:'hn',kept:1},{source:'dev',kept:1}]);
  expect(kept.cases.find(c=>c.id===id)).toMatchObject({events:[],choices:[{label:'Kept'},{label:'Undid feedback'},{label:'Too commercial'}]});
  expect(kept.cases.find(c=>c.source==='dev')?.engagement).toEqual({comments:0,reactions:12});
  const later=await run(kept);
  expect(later.history[0]!.discovery?.counts.map(c=>c.kept)).toEqual([0,0]);
  const released=await choose(later,{kind:'release',work:kept.daily!.work[0]!.id});
  expect(released.history[1]!.discovery?.counts.map(c=>c.kept)).toEqual([0,0]);
  expect(released.cases.every(c=>c.choices?.[0]?.label==='Released')).toBe(true);
});

it('hides muted material, distinguishes a failed read from an empty one and never stores raw errors',async()=>{
  const {view,choose,run}=await discovery(async source=>{
    if(source==='dev') throw Error('private error');
    return source==='hn'?{hits:[question(1)]}:{results:[]};
  },{sources:['hn','dev','podcasts']});
  expect(view.history[0]!.discovery!.counts).toMatchObject([
    {source:'hn',found:1},{source:'dev',failed:1,found:0},{source:'podcasts',failed:0,found:0}]);
  expect(JSON.stringify(view.history)).not.toContain('private error');
  const muted=await choose(view,{kind:'mute',value:'sourdough'});
  expect(muted.history[0]!.discovery?.items).toEqual([]);
  const again=await run(muted);
  expect(again.history[0]!.discovery).toMatchObject({items:[]});
  expect(again.history[0]!.discovery!.counts[0]).toMatchObject({found:1,filtered:1});
  expect((await choose(again,{kind:'unmute',value:'sourdough'})).history[0]!.discovery?.items).toEqual([]);
});

it('distinguishes unchecked GitHub threads from missing evidence and never saves comment bodies in the report',async()=>{
  const fetch=vi.fn<GrowthDeps['fetch']>(async source=>source==='github'?{items:Array.from({length:7},(_,i)=>({
    html_url:'https://github.com/owner/repo/issues/'+(i+1),title:'Baking bread',state:'open',comments:1,user:{type:'User',login:'chef'},
    reactions:{total_count:2}}))}:{author:'chef',partial:true,comments:[{user:{login:'other'},body:'Comment text'}]});
  const {view}=await discovery(fetch,{sources:['github'],github:{projects:[],all:true,replies:false},criteria:{maintainer:'require'}});
  const report=view.history[0]!.discovery!;
  expect(fetch).toHaveBeenCalledTimes(7);
  expect(report.counts).toMatchObject([{found:7,pending:1,filtered:6,qualified:0}]);
  expect(report.items!.find(c=>c.status==='filtered')).toMatchObject({engagement:{comments:1,reactions:2},why:expect.stringMatching(/Could not verify/)});
  expect(JSON.stringify(report)).not.toContain('Comment text');
});
