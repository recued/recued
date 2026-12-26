/** Marketing & Audience Growth, as markup: the GitHub projects, what the AI suggests for a find and what it set aside.
 *  The clicks are in `e2e/automation-growth.spec.ts`. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GrowthCase, GrowthProfile, GrowthView } from '@recued/contracts';
import { covers, daily, suggestion } from '../growth-daily.js';
import { caseDetail, schedule } from '../growth-review.js';
import { readSetup, setupForm } from '../growth-setup.js';

const at = Date.parse('2026-12-23T08:00-08:00');
const profile: GrowthProfile = {
  review:{goal:'conversations',capacity:3}, business:'Front desk', website:'https://example.org', audience:'Small hotels', voice:'Plain English',
  topics:['rostering'], competitors:[], sources:['github'], github:{projects:['acme/rota','cedar/desk'],replies:false}, sort:true,
  channels:['reply','article'], evidence:[{fact:'Schedules can be exported as CSV.',url:'https://example.org/manual'}],
  model:'slot_2', daily_calls:3, daily_tokens:30000, time:'08:00', zone:'America/Los_Angeles', responses:false, plan:false, performance:false,
};
const find = (id:string, more:Partial<GrowthCase>): GrowthCase => ({ id, source:'github', title:'Who plans the night shift?',
  url:'https://github.com/acme/rota/issues/'+id, excerpt:'We tried rostering by phone.', score:55, reasons:['Topic · rostering'], opened:at,
  drafts:[], watching:false, updates:[], events:[], ...more });
const answer = find('1',{sorted:{pile:'answer',why:'They ask for a <b>printed</b> plan.'}});
const aside = find('2',{title:'Release notes',sorted:{pile:'none',why:'Only news.'}});
const view: GrowthView = {
  state:'manual', ready:1, revision:4, campaign:'default', profile, next_checks:{}, cases:[answer], history:[],
  usage:{day:'2026-12-23',calls:1,tokens:9000}, can_read:true, can_feed:true, can_github:true, can_schedule:true, running:false,
  daily:{ work:[],blocked:[],muted:[],aside:[aside],reports:[],adviceText:'',today:'2026-12-23',holds:{},matches:[],suggested:[],week:'2026-12-21',used:0,
    groups:[{cases:['1'],origins:1,reasons:['Topic · rostering'],step:'Check the project rules',shortlist:true}],attention:[] },
};
afterEach(()=>vi.unstubAllGlobals());

describe('growth setup',()=>{
  const form = (more:Partial<GrowthView>) => setupForm({...view,...more},[],'America/Los_Angeles');
  const read = (fields:Record<string,string>) => {
    vi.stubGlobal('FormData',class { get=(k:string)=>fields[k]??null; has=(k:string)=>k in fields; });
    return readSetup({} as HTMLFormElement);
  };

  it('shows the saved projects and takes them one per line or with commas',()=>{
    expect(form({})).toMatch(/name="github-projects"[^>]*>acme\/rota\ncedar\/desk</);
    const github = {github:'on','github-projects':'https://github.com/acme/rota, cedar/desk\n\n other/one '};
    expect(read(github)).toMatchObject({sources:['github'],
      github:{projects:['https://github.com/acme/rota','cedar/desk','other/one'],replies:false}});
    expect(read({...github,'github-replies':'on'}).github?.replies).toBe(true);
    expect(read({'github-projects':'acme/rota'})).not.toHaveProperty('github');
    expect(form({can_github:false})).not.toContain('name="github"');
  });

  it('starts a new setup with sorting on, leaves an earlier one as it was and needs an AI and the daily review',()=>{
    const {sort:_,...earlier} = profile;
    expect(form({campaign:'new',profile:undefined})).toContain('name="sort" checked');
    expect(form({profile:earlier})).not.toContain('name="sort" checked');
    const on = {sort:'on',review:'on',model:'slot_2'};
    expect(read(on).sort).toBe(true);
    const without: Record<string,string>[] = [{...on,model:'off'},{sort:'on',model:'slot_2'},{review:'on',model:'slot_2'}];
    for (const fields of without) expect(read(fields)).not.toHaveProperty('sort');
  });
});

describe('growth review',()=>{
  it('shows what the AI suggests and why, and lists what it set aside with a way back',()=>{
    const html = daily(view,profile,at,()=>'');
    expect(html).toContain('AI suggests · <strong>Answer it there · They ask for a &lt;b&gt;printed&lt;/b&gt; plan.</strong>');
    expect(html).toMatch(/Set aside by AI · 1<[\s\S]*Release notes[\s\S]*Only news\.[\s\S]*data-growth="bring-back\/2"/);
    // An open case on this pile is one the owner brought back.
    expect(suggestion(aside)).toBe('');
  });

  it('names the projects it searches and leaves comments there to the owner unless they allowed AI drafts',()=>{
    expect(schedule(view,profile)).toContain('Searches GitHub issues in acme/rota, cedar/desk for rostering.');
    const detail = (replies:boolean) => caseDetail(answer,{...profile,github:{...profile.github!,replies}},undefined,at,view);
    expect(detail(false)).toContain('AI drafts are off for this project.');
    expect(detail(true)).not.toContain('AI drafts are off');
    expect(covers(answer.url)).toBe('this project');
  });
});
