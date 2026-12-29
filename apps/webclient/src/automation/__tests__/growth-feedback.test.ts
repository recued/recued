import { expect, it } from 'vitest';
import { growthRejections, type GrowthCase, type GrowthProfile, type GrowthView } from '@recued/contracts';
import { daily, decisions } from '../growth-daily.js';

const profile: GrowthProfile = {
  review:{goal:'conversations',capacity:2}, business:'Front desk', website:'https://example.org',
  audience:'Hotels', voice:'Plain English', topics:['rostering'], competitors:[], sources:['dev'],
  channels:['article'], evidence:[], model:'off', daily_calls:0, daily_tokens:0,
  time:'08:00', zone:'UTC', responses:false, plan:false, performance:false,
};
const item: GrowthCase = {
  id:'post', source:'dev', title:'Who plans the <night> shift?', url:'https://dev.to/baker/rota',
  excerpt:'', score:55, reasons:[], opened:1, drafts:[], watching:false, updates:[], events:[],
};
const view: GrowthView = {
  state:'manual', ready:1, revision:4, profile, next_checks:{}, cases:[item], history:[],
  usage:{day:'2026-12-23',calls:0,tokens:0}, can_read:true, can_criteria:true, can_schedule:true, running:false,
  daily:{work:[],blocked:[],muted:[],reports:[],adviceText:'',today:'2026-12-23',holds:{},matches:[],
    suggested:[],week:'2026-12-21',used:0,attention:[],
    groups:[{cases:[item.id],origins:1,reasons:[],step:'Check the rules',shortlist:true}]},
};
const review=(v:GrowthView)=>daily(v,profile,1,()=>'');

it('links eligible contributions to their own follow-ups and distinguishes due exchanges from other reminders',()=>{
  const work=['due','future','new','blocked'].map(id=>({id,kept:1,cases:[item.id],due:1}));
  const d={...view.daily!,work,groups:[],followView:{due:1,items:[
    {work:'due',reply:'r1',open:'n1',due:true},{work:'future',reply:'r2',open:'n2',due:false},
    {work:'new',reply:'r3'},{work:'blocked'},
  ]}};
  const html=review({...view,daily:d});
  expect(html).toContain('Private follow-ups · 1 due');
  expect(html).toContain('data-growth="follow/due"');
  expect(html).toContain('data-growth="follow/future"');
  expect(html).toContain('data-growth="follow/new"');
  expect(html).not.toContain('data-growth="follow/blocked"');
  expect(review({...view,daily:{...d,followView:undefined}})).not.toContain('data-growth="follow');
});

it('shows the shared words, supporting links and a private idea without keeping or drafting it',()=>{
  const other:GrowthCase={...item,id:'another',title:'Where can I check a night shift?',url:'https://example.org/question'};
  const idea={id:'idea',question:'Night shift <recipe>',entries:[],audience:'Hotels',revision:'1',source:'Ideas'};
  const d={...view.daily!,groups:[],ideas:[idea],
    problems:[{topic:'rostering',terms:['night','shift'],cases:[item.id,other.id],idea:idea.id}]};
  const html=review({...view,daily:d,cases:[item,other]});
  expect(html).toContain('rostering · 2 sources');
  expect(html).toContain('“night”, “shift”');
  expect(html).toContain('Who plans the &lt;night&gt; shift?');
  expect(html).toContain('href="'+other.url+'"');
  expect(html).toContain('data-growth="ideas/idea">Review tutorial idea · Night shift &lt;recipe&gt;');
  expect(html).toContain('data-growth="split/another"');
  expect(html).not.toMatch(/data-growth="(?:keep|prepare|draft)/);
});

const sorting:GrowthProfile={...profile,model:'slot_2',sort:true,
  criteria:{instructions:'Look for a request for help',maxDaily:0}};
const localNotice='Ranked locally. AI has not checked your instructions.';

it('distinguishes a local preference from an AI verdict when sorting has no budget',()=>{
  const group={...view.daily!.groups[0]!,reasons:['Keyword · hotels']};
  const v={...view,cases:[{...item,preference:5}],daily:{...view.daily!,groups:[group]}};
  const html=daily(v,sorting,1,()=>'');
  expect(html).toContain('Keyword · hotels');
  expect(html).toContain(localNotice);
  expect(html).not.toContain('AI suggests');
  expect(html).not.toContain(sorting.criteria!.instructions!);
  expect(daily(v,{...sorting,sort:undefined},1,()=>'')).not.toContain(localNotice);
  expect(daily(v,{...sorting,criteria:{}},1,()=>'')).not.toContain(localNotice);
});

it('marks only public finds without verdicts, even inside a group with an AI suggestion',()=>{
  const first:GrowthCase={...item,sorted:{pile:'make',why:'Offer an example'}};
  const related:GrowthCase={...item,id:'related'};
  const selected:GrowthCase={...item,id:'mine',source:'owner'};
  const restored:GrowthCase={...item,id:'back',sorted:{pile:'none',why:'Off topic'}};
  const cases=[first,related,selected,restored];
  const group={...view.daily!.groups[0]!,shortlist:false,cases:cases.map(c=>c.id)};
  const v={...view,cases,daily:{...view.daily!,groups:[group]}};
  const html=daily(v,{...sorting,criteria:{instructions:'Prefer questions'}},1,c=>'<b>'+c.id+'</b>');
  expect(html).toContain('AI suggests');
  expect(html.split(localNotice)).toHaveLength(2);
  expect(html.indexOf(localNotice)).toBeGreaterThan(html.indexOf('<b>related</b>'));
  expect(html.indexOf(localNotice)).toBeLessThan(html.indexOf('<b>mine</b>'));
});

it('offers the same reasons on the daily list and on the case, and keeps the older server action',()=>{
  for(const html of [review(view),decisions(item,view)]) {
    for(const [why,label] of Object.entries(growthRejections)) {
      expect(html).toContain('data-growth="reject/post/'+why+'">'+label);
    }
  }
  const legacy = {...view,can_criteria:undefined};
  for(const html of [review(legacy),decisions(item,legacy)]) {
    expect(html).toContain('data-growth="wrong/post">Wrong audience');
    expect(html).not.toContain('data-growth="reject/');
  }
});

it('shows the recorded reason and lets the owner undo it from the list or the case',()=>{
  const passed:GrowthCase={...item,feedback:{kind:'wrong',reason:'commercial'}};
  const v={...view,cases:[passed],daily:{...view.daily!,groups:[]}};
  for(const html of [review(v),decisions(passed,v)]) {
    expect(html).toContain('Too commercial');
    expect(html).toContain('data-growth="undo/post">Undo feedback');
    expect(html).not.toContain('data-growth="keep/post"');
  }
  expect(decisions({...item,feedback:{kind:'wrong'}},view)).toContain('Wrong audience');
  expect(review(v)).not.toContain('<night>');
});

it('shows the proposed change and its cost with only a route to Setup',()=>{
  const suggestions=[{message:'Exclude <script>sale</script>',kept:12,excluded:5,keptExcluded:2}];
  const html=review({...view,daily:{...view.daily!,suggestions}});
  expect(html).toContain('Exclude &lt;script&gt;sale&lt;/script&gt;');
  expect(html).toContain('12 would pass');
  expect(html).toContain('5 would be filtered out');
  expect(html).toContain('2 of those were kept by you');
  expect(html).toContain('data-growth="setup"');
  expect(html).not.toContain('data-growth="save');
});
