import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import type { GrowthProfile, GrowthResearchChange } from '@recued/contracts';
import { createGrowth } from '../growth.js';
import { growthBooks } from '../growth-books.js';
import { sortInput } from '../growth-sorting.js';

const now=()=>Date.parse('2026-12-21T12:00:00Z');
const profile:GrowthProfile={
  review:{goal:'conversations',capacity:4}, business:'Front desk', website:'https://example.org',
  audience:'Hotels', voice:'Short', topics:['rostering'], competitors:[], sources:['feed'],
  feeds:['https://north.example/news','https://south.example/news'],channels:['article'],
  evidence:[{fact:'We share the weekly rota.',url:'https://example.org/rota'}],model:'off',
  daily_calls:0,daily_tokens:0,time:'09:00',zone:'UTC',responses:false,plan:false,performance:false,
};
const source={url:'https://north.example/swaps',title:'Rostering for overnight swaps?',
  excerpt:'We phone the front desk. Nobody can see who is free.'};
const other={url:'https://south.example/rota',title:'Can rostering prevent overnight swaps?',excerpt:'Email is too slow.'};
const note='Private interview plan for Mira';
const quote='We phone the front desk.';
let db:Database.Database;
afterEach(()=>db.close());
async function setup() {
  db=new Database(':memory:');
  const key=randomBytes(32);
  const reads=vi.fn(()=>true);
  const fetch=vi.fn(async (_:string,term:string)=>term===profile.feeds![0]?[source]:[other]);
  const generate=vi.fn(async()=>{throw Error('Unexpected model call');});
  const deps={db,workspace:'owner',key:()=>key,now,installed:()=>4,available:()=>true,
    reads,supportsFeeds:()=>true,activate:()=>false,ai:()=>false,fetch,generate};
  const {command,summary}=createGrowth(deps);
  const start=await command({action:'save',revision:0,profile});
  const v=await command({action:'run',revision:start.revision,check:'discover'});
  const id=v.cases.find(c=>c.url===source.url)!.id;
  expect(v.daily!.problems?.[0]?.cases).toContain(id);
  const save={kind:'save',id,quote,category:'workaround',note} as const;
  const change=(revision:number,change:GrowthResearchChange)=>command({action:'research',revision,change});
  const stored=()=>growthBooks(db,'owner',deps.key,now).open('default').read();
  fetch.mockClear();
  return {v,id,command,save,change,reads,summary,stored,generate,fetch};
}

it('binds a literal selection to its own source and keeps the private reading out of summaries and model inputs',async()=>{
  const {v,id,command,save,change,stored,fetch,generate,summary}=await setup();
  const input=()=>{
    const b=stored();
    return sortInput({...profile,model:'slot_2'},b,b.cases,now());
  };
  const before=input();
  const saved=await change(v.revision,save);
  const expected={id,url:source.url,title:source.title,found:now(),quote,category:'workaround',note};
  expect(saved.daily!.researchView).toEqual([expected]);
  expect(stored().desk!.research).toEqual([expected]);
  expect(db.serialize().includes(Buffer.from(note))).toBe(false);
  expect(input()).toEqual(before);
  expect(JSON.stringify([summary(),saved.campaigns,saved.history,saved.daily!.reports])).not.toContain(note);
  const second=await command({action:'save',campaign:'new',revision:0,profile:{...profile,campaignName:'New group'}});
  expect(JSON.stringify(second)).not.toContain(note);
  await expect(command({action:'research',campaign:second.campaign,revision:second.revision,change:save})).rejects.toThrow(/exact words/);
  const reload=await command({action:'save',revision:saved.revision,profile});
  expect(reload.daily!.researchView).toEqual([expected]);
  await expect(change(saved.revision,{kind:'remove',id})).rejects.toThrow(/changed/);
  const edited=await change(reload.revision,{kind:'correct',id,category:'problem',quote:'overnight swaps'});
  expect(edited.daily!.researchView).toEqual([{...expected,category:'problem',quote:'overnight swaps',note:undefined}]);
  await command({action:'clear',revision:edited.revision});
  expect(stored().desk).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

it('rejects attribution to another source, private links, invented text and stale membership in a group',async()=>{
  const {v,id,command,save,change,reads}=await setup();
  const manual=await command({action:'capture',revision:v.revision,title:'Rostering for overnight swaps?',
    url:'https://mine.example/private',excerpt:quote});
  const owner=manual.cases.find(c=>c.source==='owner')!;
  for(const attempt of [{...save,id:owner.id},{...save,quote:other.excerpt},{...save,quote:'We phone who is free.'},
      {...save,note:'x'.repeat(351)},{...save,url:other.url}])
    await expect(change(manual.revision,attempt)).rejects.toThrow();
  reads.mockReturnValue(false);
  await expect(change(manual.revision,save)).rejects.toThrow(/exact words/);
  reads.mockReturnValue(true);
  const split=await command({action:'choose',revision:manual.revision,decision:{kind:'split',id}});
  await expect(change(split.revision,save)).rejects.toThrow(/exact words/);
  expect((await command({action:'get'})).daily!.researchView).toEqual([]);
});

it('allows one entry per source and keeps notes editable and removable after the group disappears',async()=>{
  const {v,id,command,save,change,reads}=await setup();
  const saved=await change(v.revision,save);
  await expect(change(saved.revision,save)).rejects.toThrow(/Correct/);
  const separated=await command({action:'choose',revision:saved.revision,decision:{kind:'split',id}});
  expect(separated.daily!.problems).toEqual([]);
  reads.mockReturnValue(false);
  await expect(change(separated.revision,{...save,kind:'correct',quote:source.title})).rejects.toThrow(/exact words/);
  const corrected=await change(separated.revision,{...save,kind:'correct',category:'objection',note:'New reading'});
  expect(corrected.daily!.researchView).toMatchObject([{id,quote,category:'objection',note:'New reading'}]);
  const removed=await change(corrected.revision,{kind:'remove',id});
  expect(removed.daily!.researchView).toEqual([]);
  expect(JSON.stringify(await command({action:'get'}))).not.toContain('New reading');
});
