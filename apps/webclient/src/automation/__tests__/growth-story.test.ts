import { expect, it } from 'vitest';
import type { GrowthIdea, GrowthProfile, GrowthView, GrowthWork } from '@recued/contracts';
import { ideas } from '../growth-ideas.js';
import { render } from '../growth-story.js';

const profile: GrowthProfile = {
  business:'Private brand', website:'https://private.example', audience:'Private audience', voice:'Plain',
  topics:['Orders'], competitors:[], sources:[], channels:['article'], review:{goal:'conversations',capacity:2},
  evidence:[{fact:'An unrelated fact',url:'https://other.example'}], model:'off', daily_calls:0, daily_tokens:0,
  time:'08:00', zone:'UTC', responses:false, plan:false, performance:false,
};
const entry = {section:'Private section',name:'Private name',detail:'Private instructions'};
const proof = {fact:'The sample lists a bake time for each tray.',url:'https://baker.example/guide'};
const claim = {title:'How early should the first tray go in?',fact:proof};
const idea: GrowthIdea = {
  id:'one', question:'Can Mina change her order?', audience:'Private customer', entries:[entry],
  source:'Private catalog', revision:'a', public:claim,
};
const work: GrowthWork = {
  id:'article', cases:['find'], idea:idea.id, kept:5, checked:6,
  route:{name:'Journal',url:'https://journal.example',channel:'article',format:'demo',audience:'Private group',
    rules:'Private editorial note',step:'Private next step',policy:'assisted',proof},
  draft:{author:'owner',channel:'article',title:'Private draft',text:'Earlier edits',evidence:[proof],at:7},
};
function view(i:GrowthIdea,choices:GrowthWork[]=[],holds:Record<string,string>={}):GrowthView {
  return {
    revision:2, campaign:'default', ready:0, state:'manual', profile, next_checks:{}, history:[],
    usage:{day:'2026-12-27',calls:0,tokens:0}, can_read:true, can_schedule:false, running:false,
    cases:[{id:'find',source:'owner',url:'https://private.example/message',title:'Mina’s order',
      excerpt:'Copied text from the audience',score:0,reasons:[],opened:1,drafts:[],watching:false,updates:[],events:[]}],
    daily:{work:choices,blocked:[],muted:[],reports:[],adviceText:'',today:'2026-12-27',holds,groups:[],suggested:[],
      matches:[{idea:i.id,cases:['find'],terms:['Private keywords']}],week:'2026-12-21',used:0,attention:[],
      library:{name:i.source,revision:'a',notes:'Private limits',entries:[entry]},ideas:[i]},
  };
}

it('keeps the post to the two verified strings and the reference outside it, without changing the draft',()=>{
  const v=view({...idea,article:'https://private.example/old'},[work]);
  const before=structuredClone(v);
  const plan=render(v,idea.id);
  const wording=plan.match(/<article\b[^>]*>([\s\S]*?)<\/article>/)?.[1];
  expect(wording).toContain(claim.title);
  expect(wording).toContain(proof.fact);
  expect(wording).not.toMatch(/https:|Journal|Question ·|Limit ·/);
  expect(plan).toContain('Public wording for review');
  expect(plan.slice(plan.indexOf('Short plan'))).toContain(claim.title);
  expect(plan).toContain(proof.url);
  for(const text of [idea.question,idea.audience,idea.source,entry.name,entry.detail,work.route!.rules,
    work.route!.step,work.draft!.text,work.draft!.title,profile.business,profile.audience,profile.evidence[0]!.fact,
    v.daily!.library!.notes,v.cases[0]!.excerpt,v.cases[0]!.title,'private.example']) expect(plan).not.toContain(text);
  expect(plan).toContain('data-growth="work/article"');
  expect(plan).not.toMatch(/data-growth="(?:copy|prepare|save|keep|covered|handoff)/);
  expect(v).toEqual(before);
});

it('offers private planning before a destination is chosen and escapes the public wording',()=>{
  const v=view({...idea,public:{title:'Bake <two> trays',fact:{...proof,fact:'Read A & B.'}}});
  const plan=render(v,idea.id);
  expect(plan).toContain('Private planning only');
  expect(plan).toContain('What does “Bake &lt;two&gt; trays” look like in practice?');
  expect(plan).toContain('Read A &amp; B.');
  expect(plan).not.toContain('Public wording for review');
  for(const step of ['Question','Demonstration','Result','Limit']) expect(plan).toContain(step+' · ');
});

it('requires the selected idea’s current proof, even when an old destination still has the fact',()=>{
  for(const i of [{...idea,stale:true},{...idea,public:undefined}]) {
    const v=view(i,[work]);
    expect(ideas(v,profile)).not.toContain('data-growth="story/');
    expect(render(v,i.id)).toContain('Verify a current');
    expect(render(v,i.id)).not.toContain(proof.fact);
  }
  expect(render(view(idea,[work]),'missing')).not.toContain(proof.fact);
  for(const url of ['', 'http://baker.example', 'https://key@baker.example']) {
    const v=view({...idea,public:{...claim,fact:{...proof,url}}});
    expect(render(v,idea.id)).not.toContain(proof.fact);
  }
});

it('leaves human writing to the owner and isolates an assisted article for the same idea',()=>{
  const manual:GrowthWork={...work,id:'manual',route:{...work.route!,policy:'human',name:'Manual forum'}};
  const alone=render(view(idea,[manual]),idea.id);
  expect(alone).toContain('Human writing only');
  expect(alone).not.toMatch(/<article|Short plan|data-growth="work/);
  const mixed=render(view(idea,[manual,work]),idea.id);
  expect(mixed).toContain('data-growth="work/article"');
  expect(mixed).not.toMatch(/Manual forum|data-growth="work\/manual"/);
});

it('does not offer wording for an article on hold, with invalidated rules or using other proof',()=>{
  for(const v of [view(idea,[work],{article:'Blocked'}),view(idea,[{...work,invalidated:true}]),
    view(idea,[{...work,checked:undefined}]),view(idea,[{...work,route:{...work.route!,proof:{...proof,fact:'Old fact'}}}]),
    view(idea,[{...work,route:{...work.route!,proof:{...proof,url:'https://other.example'}}}])]) {
    expect(render(v,idea.id)).not.toMatch(/<article|data-growth="work/);
  }
});

it('asks for a new claim when the public wording itself carries a link or contact',()=>{
  for(const text of ['Read https://private.example/report', 'Contact @person', 'email@example.org']) {
    const v=view({...idea,public:{...claim,fact:{...proof,fact:text}}},[]);
    const plan=render(v,idea.id);
    expect(plan).toContain('verify the claim again');
    expect(plan).not.toContain(text);
  }
});
