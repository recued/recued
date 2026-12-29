import { describe, expect, it } from 'vitest';
import type { GrowthCase, GrowthCriteria, GrowthDecision, GrowthProfile, GrowthRejection } from '@recued/contracts';
import type { GrowthBook } from '../growth-checks.js';
import { choose, dailyReview } from '../growth-daily.js';
import { ideaMatches } from '../growth-ideas.js';

const now = Date.parse('2026-12-26T10:00Z');
const profile: GrowthProfile = {
  review:{goal:'conversations',capacity:4}, business:'Front desk', website:'https://example.org',
  audience:'Hotels', voice:'Short', topics:['rostering'], competitors:[], sources:['github','dev'],
  github:{projects:['acme/rota'],replies:false}, channels:['reply'], evidence:[], model:'off',
  daily_calls:0, daily_tokens:0, time:'09:00', zone:'UTC', responses:false, plan:false, performance:false,
};
const find = (id:string, more:Partial<GrowthCase>={}): GrowthCase => ({
  id, title:'Rostering for hotels', source:'github', url:'https://github.com/acme/rota/issues/'+id,
  excerpt:'', published:now-3600000, issue:{state:'open',bot:false}, score:55, reasons:[], opened:now,
  drafts:[], watching:false, updates:[], events:[], ...more,
});
const book = (...cases:GrowthCase[]): GrowthBook => ({
  revision:1, mode:'manual', usage:{day:'2026-12-26',calls:0,tokens:0}, next:{}, baseline:{},
  history:[], seen:[], cases, desk:{work:[],muted:[],blocked:[]},
});
const decide = (b:GrowthBook, x:GrowthDecision) => choose(b,profile,now,true,x);
const groups = (b:GrowthBook) => dailyReview(b,profile,now,true).groups.map(g=>g.cases);

describe('Daily feedback',()=>{
  it('records a reason for one find, then undoes only that feedback',()=>{
    const one=find('1',{separate:true});
    const b=book(one,find('2'));
    decide(b,{kind:'reject',id:'1',reason:'expertise'});
    expect(one.feedback).toEqual({kind:'wrong',reason:'expertise'});
    expect(groups(b)).toEqual([['2']]);
    expect(()=>decide(b,{kind:'keep',id:'1'})).toThrow();
    decide(b,{kind:'undo',id:'1'});
    expect(one.feedback).toBeUndefined();
    expect(groups(b)).toEqual([['1'],['2']]);
  });

  it('requires a known reason and refuses to hide kept work',()=>{
    const c=find('1');
    const b=book(c);
    for(const reason of [undefined, 'toString', 'too vague', ['answered']]) {
      expect(()=>decide(b,{kind:'reject',id:c.id,reason:reason as GrowthRejection})).toThrow(/reason/i);
    }
    const extra = {kind:'reject' as const,id:c.id,reason:'nothing' as const,article:'https://example.org'};
    expect(()=>decide(b,extra)).toThrow();
    decide(b,{kind:'keep',id:c.id});
    expect(()=>decide(b,{kind:'reject',id:c.id,reason:'answered'})).toThrow(/release/i);
    expect(c.feedback).toBeUndefined();
    expect(b.desk?.work[0]?.cases).toEqual([c.id]);
  });

  it('uses preferences both to choose the first source and to rank its group, without restoring filtered cases',()=>{
    const b=book(find('1',{sorted:{pile:'make',why:'Example'}}),find('2',{preference:2}),
      find('3',{title:'A different rostering question',separate:true,preference:1}),
      find('4',{preference:3,feedback:{kind:'wrong'}}),find('5',{preference:4,title:'Unrelated'}));
    expect(groups(b)).toEqual([['2','1'],['3']]);
    b.cases[2]!.preference=3;
    expect(groups(b)).toEqual([['3'],['2','1']]);
    decide(b,{kind:'keep',id:'2'});
    expect(b.desk?.work[0]?.cases).toEqual(['2','1']);
  });
});

describe('Questions from independent public sources',()=>{
  const first=()=>find('1',{title:'Rostering: how do I handle overnight swaps?'});
  const other=()=>find('2',{source:'dev',url:'https://dev.to/nora/night',title:'Can rostering prevent overnight swaps?'});
  const problems=(b:GrowthBook,p=profile,reads=true)=>ideaMatches(dailyReview(b,p,now,reads),p,b.cases,reads).problems;
  const idea={id:'idea',question:'A tutorial on rostering for overnight swaps',entries:[],
    audience:'Hotels',source:'Guide',revision:'1'};

  it('surfaces a local tutorial match, keeping individual replies and owner choices separate',()=>{
    const b=book({...first(),sorted:{pile:'answer',why:'They need an answer'}},other());
    b.desk!.ideas=[idea];
    expect(groups(b)).toHaveLength(2);
    expect(problems(b)).toEqual([{topic:'rostering',terms:['overnight','swaps'],cases:['1','2'],idea:'idea'}]);
    expect(b.desk!.work).toEqual([]);
    expect(problems(b,profile,false)).toEqual([]);
    expect(problems(b,{...profile,sources:['github']})).toEqual([]);
    expect(problems(b,{...profile,criteria:{keywords:[{text:'prevent',mode:'exclude'}]}})).toEqual([]);
    decide(b,{kind:'split',id:'1'});
    expect(problems(b)).toEqual([]);
    decide(b,{kind:'undo',id:'1'});
    expect(problems(b)).toHaveLength(1);
    decide(b,{kind:'block',id:'2'});
    expect(problems(b)).toEqual([]);
  });

  it('requires a repeated problem, discounting the same publisher, copied text, sales and private links',()=>{
    const excerpt='Every week the same people swap night duty just before the hotel opens.';
    for(const c of [
      {...other(),source:'owner' as const}, {...other(),title:'Where can I get rostering for hotels?'},
      {...other(),title:'Overnight swaps in rostering, now available'},
      {...other(),title:'Repost: '+first().title}, {...other(),excerpt},
      {...other(),url:'https://github.com/acme/rota/issues/20'},
      {...other(),feedback:{kind:'wrong' as const,reason:'commercial' as const}},
    ]) expect(problems(book({...first(),excerpt},c))).toEqual([]);
    const b=book(first(),other());
    decide(b,{kind:'publisher',id:'2',original:'1'});
    expect(problems(b)).toEqual([]);
    const ad={...other(),id:'3',feedback:{kind:'wrong' as const,reason:'commercial' as const}};
    expect(problems(book(first(),ad,{...other(),title:'Cross-post: '+ad.title}))).toEqual([]);
  });

  it('counts one origin for a syndicated feed even when the destination sites differ',()=>{
    const feed='https://digest.example/news.xml';
    const p:GrowthProfile={...profile,sources:['feed'],feeds:[feed]};
    const b=book({...first(),source:'feed',feed},{...other(),source:'feed',feed});
    expect(problems(b,p)).toEqual([]);
    b.cases[1]!.feed='https://independent.example/rss';
    p.feeds!.push(b.cases[1]!.feed!);
    expect(problems(b,p)).toHaveLength(1);
  });

  it('keeps a covered problem out after archive or publication without hiding a different question on the topic',()=>{
    const b=book(first(),other());
    b.desk!.archive=[find('3',{title:'Rostering overnight swaps at a hotel',feedback:{kind:'covered'}})];
    expect(problems(b)).toEqual([]);
    b.desk!.archive[0]!.title='Rostering new starters';
    b.desk!.ideas=[{...idea,stale:true}];
    expect(problems(b)).toHaveLength(1);
    expect(problems(b)[0]?.idea).toBeUndefined();
    b.desk!.ideas=[{...idea,article:'https://example.org/tutorial'}];
    expect(problems(b)).toEqual([]);
    b.desk!.ideas=[{...idea,question:'Rostering overnight',article:'https://example.org/overnight'}];
    expect(problems(b)).toEqual([]);
    b.desk!.ideas=[{...idea,question:'Rostering holidays',article:'https://example.org/holidays'}];
    expect(problems(b)).toHaveLength(1);
    b.desk!.ideas=[idea];
    b.desk!.work=[{id:'article',idea:idea.id,kept:now,cases:[]}];
    b.desk!.results=[{work:'article',id:'receipt',date:'2026-12-26',recorded:now,kind:'placement',note:'Private result'}];
    expect(problems(b)).toEqual([]);
  });

  it('finds failure reports without a question mark and ignores a copied commercial blurb',()=>{
    const b=book({...first(),title:'Rostering fails on overnight swaps'}, {...other(),title:'Overnight rostering breaks on holidays'});
    expect(problems(b)).toHaveLength(1);
    const ad='Our new calendar gives you a free trial today, right now on this page.';
    b.cases[0]!.excerpt=ad;
    b.cases.push(find('ad',{title:'Free trial',excerpt:ad,feedback:{kind:'wrong',reason:'commercial'}}));
    expect(problems(b)).toEqual([]);
  });
});

describe('Discovery suggestions',()=>{
  const review=(b:GrowthBook,criteria?:GrowthCriteria)=>dailyReview(b,{...profile,criteria},now,true).suggestions;
  const refused=(id:string,reason:GrowthRejection,change:Partial<GrowthCase>={})=>
    find(id,{feedback:{kind:'wrong',reason},...change});

  it('previews a repeated word against public finds, including the archive and kept cases only once',()=>{
    const title='Sponsored rostering demo';
    const b=book(find('1',{title,feedback:{kind:'wrong'}}),find('2',{title}),
      find('3',{title:'Sponsored rostering guide'}),find('4'),find('5',{title,source:'owner'}));
    b.desk!.archive=[refused('6','audience',{title:'Sponsored rostering post'})];
    b.desk!.aside=[find('7',{title:'Rostering news'})];
    b.desk!.work=[{id:'a',kept:now,cases:['3']},{id:'b',kept:now,cases:['3']}];
    // A manually added link does not belong to the search sample.
    decide(b,{kind:'reject',id:'5',reason:'audience'});
    expect(review(b)).toHaveLength(0);
    decide(b,{kind:'reject',id:'2',reason:'audience'});
    const before=structuredClone(b);
    const suggestions=review(b)!;
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({kept:2,excluded:4,keptExcluded:1});
    expect(suggestions[0]!.message).toMatch(/3.*Wrong audience.*sponsored.*Exclude/i);
    expect(b).toEqual(before);
    decide(b,{kind:'undo',id:'2'});
    expect(review(b)).toHaveLength(0);
  });

  it('counts one keep per decision, even with related finds and several contributions',()=>{
    const b=book(...['1','2','3'].map(id=>find(id,{title:'Seasonal rostering'})),find('4'));
    b.desk!.work=[{id:'first',kept:now,cases:['1','2','3']},{id:'second',kept:now,cases:['1']}];
    expect(review(b)).toHaveLength(0);
    b.desk!.work=['1','2','3'].map(id=>({id,kept:now,cases:[id]}));
    expect(review(b)).toMatchObject([{message:expect.stringMatching(/3.*kept.*seasonal.*Prefer/),kept:4,excluded:0,keptExcluded:0}]);
    decide(b,{kind:'release',work:'3'});
    expect(review(b)).toHaveLength(0);
  });

  it('uses only current public matches and offers a rule that changes their outcome',()=>{
    const b=book(...['1','2','3'].map(id=>refused(id,'answered',{issue:{state:'closed',bot:false}})),find('4'));
    expect(review(b)).toHaveLength(0);
    expect(review(b,{state:'any'})).toMatchObject([{message:expect.stringMatching(/3.*closed.*Open/),kept:1,excluded:3}]);
    b.desk!.blocked.push('github.com/acme/rota');
    expect(review(b,{state:'any'})).toHaveLength(0);
  });

  it('does not confuse a technical term with a shorter keyword that matches none of the refusals',()=>{
    const b=book(...['1','2','3'].map(id=>refused(id,'expertise',{title:'Rostering in Visual++'})));
    expect(review(b)).toHaveLength(0);
    b.cases.push(...['4','5','6'].map(id=>refused(id,'expertise',{title:'Visual rostering'})));
    expect(review(b)).toMatchObject([{message:expect.stringMatching(/3 finds.*visual/),kept:3,excluded:3}]);
  });

  it('uses the actual reply counts and other saved rules without claiming that a reply solves an issue',()=>{
    const issue=(comments:number)=>({state:'open' as const,bot:false,comments});
    const b=book(...[7,11,9].map(n=>refused(String(n),'answered',{issue:issue(n)})),
      find('4',{issue:issue(2)}),find('5',{issue:issue(6),title:'Rostering notice'}));
    const criteria:GrowthCriteria={keywords:[{text:'notice',mode:'exclude'}]};
    const before=structuredClone(criteria);
    const advice=review(b,criteria)!;
    expect(advice[0]).toMatchObject({kept:1,excluded:4,keptExcluded:0});
    expect(advice[0]!.message).toMatch(/3.*Already answered.*7 replies.*Maximum replies.*6/);
    expect(advice[0]!.message).not.toMatch(/solved/i);
    expect(criteria).toEqual(before);
    expect(review(b,{minReplies:7})).toHaveLength(0);
    expect(review(b,{minReplies:1,repliesMode:'prefer'})).toHaveLength(0);
    expect(review(b,{maxReplies:3,repliesMode:'exclude'})).toHaveLength(0);
  });

  it('uses known solutions only as evidence and counts missing facts in the preview',()=>{
    const solution=(solved:boolean)=>({state:'open' as const,bot:false,discussion:{solved,text:'Private comment text'}});
    const b=book(...['1','2','3'].map(id=>refused(id,'answered',{issue:solution(true)})),
      find('4',{issue:solution(false)}),find('5'));
    const advice=review(b)!;
    expect(advice[0]).toMatchObject({kept:1,excluded:4,keptExcluded:0});
    expect(advice[0]!.message).toMatch(/Looks solved.*Exclude/);
    expect(advice[0]!.message).not.toContain('Private comment text');
    b.cases[2]!.issue!.discussion={text:'Private comment text',partial:true};
    expect(review(b)).toHaveLength(0);
  });

  it('offers no conflicting or unusable keyword and never mines covered articles for refusals',()=>{
    const b=book(...['1','2','3'].map(id=>refused(id,'commercial',{title:'Rostering offers'})));
    expect(review(b,{keywords:[{text:'Rostering offers',mode:'require'}]})).toHaveLength(0);
    expect(review(b,{keywords:Array.from({length:12},(_,i)=>({text:'topic'+i,mode:'prefer'}))})).toHaveLength(0);
    b.cases[2]!.feedback={kind:'covered'};
    expect(review(b)).toHaveLength(0);
  });
});
