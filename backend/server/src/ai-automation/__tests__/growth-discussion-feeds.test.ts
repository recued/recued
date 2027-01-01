import { describe, expect, it, vi } from 'vitest';
import {
  growthCanDraft, growthCanWatch, growthDiscussion, growthSourceSelected, type GrowthOpportunity,
  type GrowthProfile, type GrowthRun, type RecipeDefinition,
} from '@recued/contracts';
import type { publicFetch } from '../../http-toolkit/public-fetch.js';
import { addCase, checkGrowth, type GrowthBook } from '../growth-checks.js';
import { growthPack, opportunities, readGrowthProfile, type GrowthFetch } from '../growth-sources.js';

const now = Date.UTC(2026,11,27);
const feed = 'https://github.com/acme/rota/discussions.atom';
const thread = 'https://github.com/acme/rota/discussions/';
const profile: GrowthProfile = {
  business:'Desk', website:'https://example.org', audience:'Small hotels', voice:'Plain English',
  topics:['rostering'], competitors:['Shift desk'], sources:['feed'], discussions:['acme/rota'],
  channels:['article','reply'], evidence:[{url:'https://example.org/help',fact:'Export rotas as CSV.'}],
  model:'off', daily_calls:1, daily_tokens:4000, time:'08:00', zone:'UTC',
  review:{goal:'conversations',capacity:3}, responses:false, plan:false, performance:false,
};

const emptyBook = (blocked:string[] = []):GrowthBook => ({
  revision:1, mode:'manual', next:{}, usage:{day:'',calls:0,tokens:0},
  cases:[], seen:[], history:[], baseline:{}, desk:{work:[],muted:[],blocked},
});

async function discover(p:GrowthProfile, fetch:GrowthFetch, book = emptyBook()) {
  const run:GrowthRun = {at:now,checks:['discover'],scheduled:false,added:0,activity:0,issues:[],notes:[]};
  const sort = vi.fn(async (_items:GrowthOpportunity[]) => undefined);
  await checkGrowth(book,p,run,{now,fetch,guard:()=>{},prepare:async()=>{},plan:async()=>false,sort});
  return {book,run,sort};
}

describe('Public GitHub Discussions in Marketing', () => {
  it('accepts repositories alone, keeps them separate from feeds and issues, and validates both limits', () => {
    const discussions = ['https://github.com/Acme/ROTA/','acme/rota','Bee/Desk.js'];
    const p = readGrowthProfile({...profile,feeds:[],discussions});
    expect(p.discussions).toEqual(['acme/rota','bee/desk.js']);
    expect(p.feeds).toBeUndefined();
    expect(p.github).toBeUndefined();
    expect(readGrowthProfile(p)).toEqual(p);
    for (const value of [null, 'a/b', [1], [''], ['https://example.org/a/b'], ['a/b?tab=1'], ['a/b/discussions.atom'],
      ['a/..'], ['a/b','c/d','e/f','g/h']])
      expect(() => readGrowthProfile({...profile,discussions:value})).toThrow(/GitHub Discussions/);
    for (const bad of [{sources:[]}, {review:undefined}, {discussions:[]}, {feeds:null}, {feeds:['https://a.example/rss',
      'https://b.example/rss','https://c.example/rss','https://d.example/rss']}, {responses:true}, {criteria:{maintainer:'require'}}])
      expect(() => readGrowthProfile({...profile,...bad})).toThrow();
  });

  it('reads only the selected Atom URL with the v2 feed recipe, then keeps canonical discussion links from that project', async () => {
    const recipe:RecipeDefinition = {
      recipe_id:'find-audience-feed',version:1,ttl:0,prefetch_steps:[],output:{render:[]},
      metadata:{name:'Feed',description:'Test feed',author:'test',supported_platforms:[]},
      steps:[{id:'results',ingredient:'http-get',input:{feed_address:'{{config.feed}}'}}],
    };
    const links = ['https://github.com/Acme/Rota/discussions/42/',thread+'42',thread+'43?next=x',
      'https://github.com/else/rota/discussions/4','https://github.com/acme/rota/issues/7',
      'https://github.com.example.org/acme/rota/discussions/9','https://other.example/article'];
    const xml = '<feed xmlns="http://www.w3.org/2005/Atom">'+links.map(url =>
      '<entry><title>How does rostering work?</title><link rel="alternate" href="'+url+'"/>'+
      '<updated>2026-12-26T00:00:00Z</updated><content type="html">&lt;p&gt;Night shift&lt;/p&gt;</content></entry>'
    ).join('')+'</feed>';
    const get = vi.fn<typeof publicFetch>(async url => ({
      url,status:200,status_text:'',redirects:[],headers:{},body:Buffer.from(xml),truncated:false,
    }));
    const pack = growthPack({get:()=>({scope:'installed_pack',segments:[],value:{version:'2'},written_at:now})},
      {get:id=>id===recipe.recipe_id?recipe:null,listForPack:()=>[recipe.recipe_id]},get);
    const {book,run} = await discover(readGrowthProfile(profile),pack.fetch);
    expect(get.mock.calls).toEqual([[feed,expect.objectContaining({maxRedirects:0,httpsOnly:true,overflow:'fail',maxBytes:512000})]]);
    expect(run.issues).toEqual([]);
    expect(run.discovery).toMatchObject({counts:[{source:'discussions',found:1,qualified:1}],items:[{source:'discussions',url:thread+'42'}]});
    expect(book.cases).toMatchObject([{source:'feed',feed,url:thread+'42',excerpt:'Night shift',
      published:Date.UTC(2026,11,26),watching:false,drafts:[]}]);
    const item = book.cases[0]!;
    expect(item.issue).toBeUndefined();
    expect(item.thread).toBeUndefined();
    expect(growthDiscussion(item,profile)).toBe(true);
    expect(growthSourceSelected(item,{...profile,discussions:['other/rota']})).toBe(false);
    expect(growthCanWatch(item,profile)).toBe(false);
    expect(growthCanDraft(item,'reply',profile)).toBe(false);
    expect(growthCanDraft(item,'article',profile)).toBe(true);
    expect(addCase(book,{source:'owner',title:'Same question',excerpt:'',score:25,reasons:[],
      url:'https://github.com/Acme/Rota/discussions/42#discussioncomment-3'},now)).toBeUndefined();
  });

  it('skips pasted comment links and older mixed-case history before spending a sorting slot', async () => {
    const book = emptyBook();
    const url = 'https://github.com/Acme/ROTA/discussions/42#discussioncomment-123';
    const owner = addCase(book,{source:'owner',url,title:'My notes',excerpt:'',score:25,reasons:[]},now)!;
    // Before D-434, a case that left the queue could leave only this key.
    book.seen.push('https://github.com/ACME/Rota/discussions/43');
    const p = readGrowthProfile({...profile,model:'slot_2',sort:true});
    const fetch = async () => [42,43,44].map(n => ({title:'Rostering question',url:thread+n}));
    const {run,sort} = await discover(p,fetch,book);
    expect(sort.mock.calls[0]?.[0].map(c=>c.url)).toEqual([thread+'44']);
    expect(run.added).toBe(1);
    expect(book.cases).toMatchObject([{url:thread+'44'},{id:owner.id,url,title:'My notes'}]);
    book.seen.push('https://news.example/Story');
    expect(addCase(book,{...owner,url:'https://news.example/story'},now)).toBeDefined();
  });

  it('keeps the same project boundary when an Atom address is also in the publication box', async () => {
    const feeds = ['https://github.com/ACME/Rota/discussions.atom'];
    const entries = [{title:'Rostering',url:thread+'5'},{title:'Rostering',url:'https://other.example/news'}];
    const fetch = vi.fn<GrowthFetch>(async () => entries);
    const {book} = await discover(readGrowthProfile({...profile,feeds}),fetch);
    expect(fetch.mock.calls).toEqual([['feed',feed]]);
    expect(book.cases.map(c=>c.url)).toEqual([thread+'5']);
    const plain = readGrowthProfile({...profile,feeds,discussions:undefined});
    expect(opportunities('feed',entries,plain,now,feeds[0]).map(c=>c.url)).toEqual([thread+'5']);
    expect(() => readGrowthProfile({...profile,feeds,discussions:['a/b','c/d','e/f']})).toThrow(/three/);
  });

  it('allows three of each, isolates feed failures and checks each link against its own repository', async () => {
    const feeds = ['https://news.example/rss','https://journal.example/feed','https://books.example/posts'];
    const p = readGrowthProfile({...profile,feeds,discussions:['acme/rota','north/desk','south/desk']});
    const north = 'https://github.com/north/desk/discussions.atom';
    const south = 'https://github.com/south/desk/discussions.atom';
    const article = 'https://magazine.example/story';
    const fetch = vi.fn<GrowthFetch>(async (_read,address) => {
      if (address===south) throw Error('unavailable');
      const url = address===feed ? thread+'1' : address===north ? thread+'2' : address===feeds[0] ? article : undefined;
      return url ? [{title:'A rostering question',url}] : [];
    });
    const {book,run} = await discover(p,fetch);
    expect(fetch.mock.calls).toEqual([...feeds,feed,north,south].map(url=>['feed',url]));
    expect(run.issues).toEqual(['south/desk · Feed unavailable.']);
    expect(book.cases.map(c=>c.url).sort()).toEqual([thread+'1',article]);
    const rows = [article,thread+'1'].map(url=>({title:'Rostering',url}));
    expect(opportunities('feed',rows,p,now,feed).map(c=>c.url)).toEqual([thread+'1']);
    expect(opportunities('feed',rows,p,now,'https://another.example/feed')).toEqual([]);
  });

  it('filters before sorting and never treats an Atom entry as issue evidence, even in a mixed campaign', async () => {
    const p = readGrowthProfile({...profile,model:'slot_2',sort:true,sources:['feed','github'],
      github:{projects:['acme/rota'],replies:true},criteria:{createdDays:2,language:'en',maintainer:'require',
        keywords:[{text:'night',mode:'require'},{text:'weekly',mode:'exclude'},{text:'team',mode:'prefer'}]}});
    const item = {title:'How can we use rostering for a night team?',excerpt:'',published:now};
    const fetch = vi.fn<GrowthFetch>(async read => read==='github' ? {items:[]} : [
      item, {...item,published:now-3*86400000}, {...item,title:'How can we use rostering?'},
      {...item,excerpt:'Weekly'}, {...item,title:'Comment puis je utiliser rostering night ?'},
      {...item,title:'How can we use a night light?'}, {...item,title:'How can we use rostering at night?'},
    ].map((row,i)=>({...row,url:thread+(i+1)})));
    const {book,sort} = await discover(p,fetch);
    expect(fetch.mock.calls.filter(([read])=>read!=='github')).toEqual([['feed',feed]]);
    expect(sort.mock.calls[0]?.[0].map(c=>c.url)).toEqual([thread+'1',thread+'7']);
    expect(book.cases.find(c=>c.url===thread+'1')?.preference).toBe(5);
    expect(growthCanDraft(book.cases[0]!,'reply',p)).toBe(false);
    const blocked = await discover(p,fetch,emptyBook(['github.com/acme/rota']));
    expect(blocked.sort).not.toHaveBeenCalled();
    expect(blocked.book.cases).toEqual([]);
  });
});
