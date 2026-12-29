import { expect, it } from 'vitest';
import type { GrowthDaily, GrowthProfile, GrowthReport } from '@recued/contracts';
import { weekly } from '../growth-results.js';

const profile:GrowthProfile={
  business:'Bakery',website:'https://bakery.example',audience:'Bakers',voice:'Plain',topics:['Baking'],
  review:{goal:'conversations',capacity:5},competitors:[],sources:[],channels:['article','reply'],evidence:[],
  model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'America/Los_Angeles',responses:false,plan:false,performance:false,
};
const week:GrowthReport={days:7,since:'2026-03-05',rows:[{name:'Bakery club',counts:{reply:9},events:[]}]};
function history(...reports:GrowthReport[]) {
  const daily:GrowthDaily={work:[],blocked:[],muted:[],reports,since:1,adviceText:'',today:'2026-03-11',
    holds:{},matches:[],suggested:[],week:'2026-03-09',used:0,attention:[],groups:[]};
  return weekly(daily,profile).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
}

it('shows completed contributions as the denominator, alongside later, unknown and open counts',()=>{
  const text=history({...week,comparisons:[
    {channel:'article',format:'text',complete:4,replied:1,later:1,unknown:2,pending:3},
    {channel:'reply',format:'text',complete:0,replied:0,later:0,unknown:0,pending:2},
  ]},{days:30,since:'2026-02-10',rows:week.rows,comparisons:[
    {channel:'article',format:'text',complete:12,replied:3,later:2,unknown:7,pending:3},
  ]});
  expect(text).toContain('next two dates (America/Los_Angeles)');
  expect(text).toContain('Community reply Written piece · No complete windows yet Still open 2');
  expect(text).toContain('Article Written piece · 1 of 4 in time · Small sample Later 1 · Unknown 2 · Still open 3');
  expect(text).toContain('Article Written piece · 3 of 12 in time Later 2 · Unknown 7 · Still open 3');
  expect(text).toContain('Bakery club Relevant reply 9');
});

it('distinguishes a period with replies only from a server that supplies only event totals',()=>{
  expect(history({...week,comparisons:[]})).toContain('No sends or posts recorded in this period.');
  const old=history(week);
  expect(old).toContain('Bakery club Relevant reply 9');
  expect(old).not.toMatch(/Compare results|First relevant replies|No sends or posts/);
});
