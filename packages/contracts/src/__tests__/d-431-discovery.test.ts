import { expect, it } from 'vitest';
import { growthCanDraft, growthSourceSelected, type GrowthOpportunity, type GrowthProfile } from '../automation-growth.js';

const profile: GrowthProfile = {
  business:'Hotel', website:'https://example.org', audience:'Hotels', voice:'English',
  topics:['shifts'], competitors:[], sources:['github'], channels:['reply','article'],
  github:{all:true,projects:['team/rota'],replies:true},
  evidence:[], model:'off', daily_calls:0, daily_tokens:0, time:'08:00', zone:'UTC',
  responses:false, plan:false, performance:false,
};

it('widening discovery keeps assisted replies confined to the projects the owner checked', () => {
  const item:GrowthOpportunity = { source:'github', url:'https://github.com/Team/Rota/issues/2',
    title:'Shift planner',excerpt:'',score:0,reasons:[] };
  const other = {...item,url:'https://github.com/team/rota-tools/issues/2'};
  expect(growthCanDraft(item,'reply',profile)).toBe(true);
  expect(growthSourceSelected(other,profile)).toBe(true);
  expect(growthCanDraft(other,'article',profile)).toBe(true);
  expect(growthCanDraft(other,'reply',profile)).toBe(false);
  expect(growthCanDraft(other,'pitch',profile)).toBe(false);
  expect(growthCanDraft({...other,source:'owner'},'reply',profile)).toBe(false);
  expect(growthSourceSelected(other,{...profile,github:{projects:['team/rota'],replies:true}})).toBe(false);
  expect(growthCanDraft(item,'reply',{...profile,github:{all:true,projects:[],replies:false}})).toBe(false);
});
