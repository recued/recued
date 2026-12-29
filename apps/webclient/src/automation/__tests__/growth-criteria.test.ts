import { describe, expect, it, vi } from 'vitest';
import type { GrowthCriteria, GrowthView } from '@recued/contracts';
import { readSetup, setupForm } from '../growth-setup.js';

const view: GrowthView = {
  campaign:'new', state:'setup', revision:0, ready:0, next_checks:{}, cases:[], history:[],
  usage:{day:'2026-12-27',calls:0,tokens:0}, can_read:true, can_schedule:true, running:false, can_github:true,
};
function read(fields:Record<string,string|string[]>) {
  const data=new FormData();
  for(const [field,value] of Object.entries(fields))
    for(const part of [value].flat()) data.append(field,part);
  vi.stubGlobal('FormData',function() {return data;});
  try { return readSetup({} as HTMLFormElement); }
  finally { vi.unstubAllGlobals(); }
}
const daily={review:'on',createdDays:'',language:'',keyword:[''],keywordMode:['prefer']};
const github={github:'on','github-projects':'acme/bread','github-replies':'on'};

describe('D-434 · GitHub Discussions in Setup',()=>{
  const discussions={discussions:'on','discussion-projects':' Ovens/Recipes\r\n\nloaf/tools, https://github.com/dough/books '};
  const feeds={feed:'on',feeds:'https://loaf.example.invalid/posts.atom'};

  it('sends Discussions alone through feed without opting into RSS, issue search or replies',()=>{
    const result=read({...daily,...discussions,feeds:feeds.feeds,'github-projects':'old/issues','github-replies':'on'});
    expect(result.sources).toEqual(['feed']);
    expect(result.discussions).toEqual(['Ovens/Recipes','loaf/tools','https://github.com/dough/books']);
    expect(result.feeds).toBeUndefined();
    expect(result.github).toBeUndefined();
    expect(result.criteria).toBeUndefined();
  });

  it('keeps one feed source while selecting or clearing the two lists independently of issues',()=>{
    const all=read({...daily,...github,...feeds,...discussions});
    expect(all.sources).toEqual(['github','feed']);
    expect(all.feeds).toEqual([feeds.feeds]);
    expect(all.discussions).toHaveLength(3);
    expect(all.github).toEqual({projects:['acme/bread'],replies:true});
    const rss=read({...daily,...feeds,'discussion-projects':'old/repo'});
    expect(rss.sources).toEqual(['feed']);
    expect(rss.feeds).toEqual([feeds.feeds]);
    expect(rss.discussions).toBeUndefined();
    expect(read({...daily,feeds:feeds.feeds,'discussion-projects':'old/repo'}).sources).toEqual([]);
  });

  it('offers Discussions only with its own capability and escapes the saved repository list',()=>{
    const legacy=setupForm({...view,can_feed:true,can_criteria:true},[],'UTC');
    expect(legacy).not.toContain('GitHub Discussions');
    const saved=read({...daily,...discussions,'discussion-projects':'</textarea><input name="feed">'});
    const current=setupForm({...view,can_discussions:true,can_github:false},[],'UTC',saved);
    expect(current).toContain('GitHub Discussions');
    expect(current).toContain('&lt;/textarea&gt;');
    expect(current).not.toContain('<input name="feed">');
  });
});

describe('D-431 · campaign discovery setup',()=>{
  it('leaves the old server and untouched campaigns alone, even after leaving daily review',()=>{
    const legacy=setupForm(view,[],'UTC');
    expect(legacy).not.toContain('name="github-all"');
    expect(legacy).not.toContain('name="createdDays"');
    const current=setupForm({...view,can_criteria:true},[],'UTC');
    expect(current).toContain('name="github-all"');
    expect(current).toContain('name="createdDays"');
    expect(current).not.toContain('name="maintainer"');
    const previous=read({...daily,...github,state:'open',human:'require',solved:'ignore',contacted:'ignore',maintainer:'ignore'});
    expect(previous).not.toHaveProperty('criteria');
    expect(previous.github).toEqual({projects:['acme/bread'],replies:true});
    const old=read({...github,'github-all':'on',createdDays:'0',maxDaily:'3'});
    expect(old).not.toHaveProperty('criteria');
    expect(old.github).toEqual(previous.github);
  });

  it('widens search without granting permission to draft outside the list',()=>{
    const all={...daily,...github,'github-all':'on'};
    expect(read(all).github).toEqual({projects:['acme/bread'],all:true,replies:true});
    expect(read({...all,'github-projects':'  '}).github).toEqual({projects:[],all:true,replies:false});
    const without=read({...daily,createdDays:'10',state:'closed',minReplies:'3',human:'prefer',
      contacted:'require',login:'baker','github-all':'on'});
    expect(without).not.toHaveProperty('github');
    expect(without.criteria).toEqual({createdDays:10});
  });

  it('preserves zeroes, keyword order and preferences without turning on sorting',()=>{
    const criteria:GrowthCriteria={
      createdDays:0,activeHours:0,minReplies:0,maxReplies:0,state:'any',human:'ignore',
      language:'ja',languageMode:'exclude',maintainer:'prefer',solved:'exclude',contacted:'exclude',login:'baker',
      keywords:[{text:'wait, please',mode:'require'},{text:'bread & butter',mode:'prefer'}],
      instructions:'Look for two shifts.',maxDaily:0,
    };
    const result=read({...daily,...github,createdDays:'0',activeHours:'0',minReplies:'0',maxReplies:'0',state:'any',
      human:'ignore',language:'ja',languageMode:'exclude',maintainer:'prefer',solved:'exclude',contacted:'exclude',login:' baker ',
      keyword:[' wait, please ','','bread & butter'],keywordMode:['require','exclude','prefer'],
      instructions:' Look for two shifts. ',maxDaily:'0',model:'off'});
    expect(result.criteria).toEqual(criteria);
    expect(result).not.toHaveProperty('sort');
  });

  it('clears the paired setting when language or the prior comment check is cleared',()=>{
    const off=read({...daily,...github,languageMode:'prefer',contacted:'ignore',login:'baker',maxDaily:''});
    expect(off).not.toHaveProperty('criteria');
  });

  it('uses the mode of each active limit, including zero replies, and clears it with its limit',()=>{
    const fields={...daily,...github,createdDays:'30',ageMode:'exclude',activeHours:'24',activityMode:'ignore',
      state:'closed',stateMode:'prefer',maxReplies:'0',repliesMode:'prefer'};
    expect(read(fields).criteria).toEqual({createdDays:30,ageMode:'exclude',activeHours:24,activityMode:'ignore',
      state:'closed',stateMode:'prefer',maxReplies:0,repliesMode:'prefer'});
    expect(read({...fields,createdDays:'0',activeHours:'0',state:'any',maxReplies:''}).criteria)
      .toEqual({createdDays:0,activeHours:0,state:'any'});
    expect(read({...fields,createdDays:'',activeHours:'',state:'open',stateMode:'require',maxReplies:''}))
      .not.toHaveProperty('criteria');
  });

  it('escapes saved text when reopening setup',()=>{
    const p=read({...daily,...github,keyword:['"><input name="sort">'],keywordMode:['prefer'],
      instructions:'</textarea><input name="sort">',model:'off'});
    const markup=setupForm({...view,can_criteria:true,can_github_comments:true},[],'UTC',p);
    expect(markup).toContain('&lt;/textarea&gt;');
    expect(markup).toContain('&lt;input name=&quot;sort&quot;&gt;');
    expect(markup).not.toContain('<input name="sort">');
  });
});
