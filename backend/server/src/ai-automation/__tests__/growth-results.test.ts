import { expect, it } from 'vitest';
import type { GrowthChannel, GrowthDesk, GrowthFormat, GrowthProfile, GrowthResult, GrowthWork } from '@recued/contracts';
import { recordResult, reports } from '../growth-results.js';

const now=Date.parse('2026-03-11T00:00:00-07:00');
const proof={url:'https://bakery.example/guide',fact:'The guide has three steps.'};
const profile:GrowthProfile={
  business:'Bakery',website:'https://bakery.example',audience:'Bakers',voice:'Plain',topics:['Baking'],
  review:{goal:'conversations',capacity:5},competitors:[],sources:[],channels:['article','reply','pitch'],evidence:[proof],
  model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'America/Los_Angeles',responses:false,plan:false,performance:false,
};
function contribution(id:string,channel:GrowthChannel='article',format:GrowthFormat='text'):GrowthWork {
  return {id,cases:['same-question'],kept:0,route:{name:'Bakery club',url:'https://club.example/oven',channel,format,
    audience:'Bakers',rules:'Private invitation',policy:'assisted',step:'Try it',proof}};
}
function fixture(...work:GrowthWork[]) {
  const desk:GrowthDesk={work,blocked:[],muted:[]};
  function record(work:string|undefined,kind:GrowthResult['kind'],date:string,corrects?:string) {
    recordResult(desk,profile,now,{work,kind,date,note:'Private observation'},corrects);
    return desk.results![0]!.id;
  }
  return {record,review:(at=now)=>reports(desk,profile,at).reports};
}

it('uses the contribution date for each window, leaving older and unassigned replies in the event totals',()=>{
  const {record,review}=fixture(...['earlier','month','old','new'].map(id=>contribution(id)));
  record('earlier','action','2026-02-09');
  record('earlier','reply','2026-02-10');
  record('month','action','2026-02-10');
  record('month','reply','2026-02-10');
  record('old','action','2026-03-04');
  record('old','reply','2026-03-05');
  record('new','action','2026-03-05');
  record(undefined,'reply','2026-03-06');
  const [week,month]=review();
  expect(week!.rows.map(r=>r.counts)).toEqual([{reply:1},{action:1,reply:1}]);
  expect(week!.comparisons).toEqual([{channel:'article',format:'text',complete:1,replied:0,later:0,unknown:1,pending:0}]);
  expect(month!.comparisons).toEqual([{channel:'article',format:'text',complete:3,replied:2,later:0,unknown:1,pending:0}]);
});

it('waits for all three local dates even for a known reply, crossing the spring clock change',()=>{
  const {record,review}=fixture(contribution('sun'),contribution('mon'));
  record('sun','action','2026-03-08');
  record('sun','reply','2026-03-10');
  record('mon','action','2026-03-09');
  record('mon','reply','2026-03-09');
  expect(review(now-1)[0]!.comparisons).toMatchObject([{complete:0,replied:0,pending:2}]);
  expect(review()[0]!.comparisons).toMatchObject([{complete:1,replied:1,pending:1}]);
});

it('uses the earliest relevant reply once, then recomputes both the first reply and the window after corrections',()=>{
  const {record,review}=fixture(contribution('one'));
  const action=record('one','action','2026-03-05');
  const first=record('one','reply','2026-03-07');
  record('one','reply','2026-03-08');
  expect(review()[0]!.comparisons).toMatchObject([{complete:1,replied:1,later:0,unknown:0}]);
  record('one','unrelated','2026-03-07',first);
  expect(review()[0]!.comparisons).toMatchObject([{complete:1,replied:0,later:1,unknown:0}]);
  record('one','action','2026-03-06',action);
  expect(review()[0]!.comparisons).toMatchObject([{complete:1,replied:1,later:0,unknown:0}]);
});

it('keeps formats and channels separate and leaves drafts, skips and uncertain sends out',()=>{
  const skipped=contribution('skip','reply');
  skipped.draft={channel:'reply',title:'Starter',text:'Mix it',at:0,author:'template',evidence:[proof]};
  const {record,review}=fixture(skipped,contribution('draft'),contribution('maybe'),contribution('guide'),
    contribution('demo','article','demo'),contribution('answer','reply','demo'));
  record('skip','skipped','2026-03-05');
  record('maybe','pending','2026-03-05');
  expect(review()[0]!.comparisons).toEqual([]);
  for(const id of ['guide','demo','answer']) record(id,'action','2026-03-05');
  record('guide','unrelated','2026-03-05');
  record('demo','inquiry','2026-03-06');
  record('answer','reply','2026-03-06');
  const rows=review()[0]!.comparisons!;
  expect(rows).toHaveLength(3);
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({channel:'article',format:'text',complete:1,unknown:1}),
    expect.objectContaining({channel:'article',format:'demo',complete:1,unknown:1}),
    expect.objectContaining({channel:'reply',format:'demo',complete:1,replied:1}),
  ]));
});
