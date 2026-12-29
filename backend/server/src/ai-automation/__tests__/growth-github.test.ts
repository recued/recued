import { describe, expect, it, vi } from 'vitest';
import type { GrowthProfile } from '@recued/contracts';
import { readIssueComments } from '../growth-github.js';
import { evaluateCriteria } from '../growth-criteria.js';
import { issueComments, opportunities } from '../growth-sources.js';

const url = 'https://github.com/Example-Co/rotas.js/issues/42';
const api = 'https://api.github.com/repos/Example-Co/rotas.js/issues/42';
const profile: GrowthProfile = {
  business:'Desk', website:'https://example.org', audience:'Hotels', voice:'Plain', topics:['rotas'], competitors:[],
  sources:['github'], github:{projects:['example-co/Rotas.JS'],replies:false}, channels:['article'], evidence:[],
  model:'off', daily_calls:1, daily_tokens:4000, time:'08:00', zone:'UTC', responses:false, plan:false, performance:false,
};
const now = Date.UTC(2026,11,27);
const issue = { html_url:url, state:'open', user:{type:'User',login:'Ari'}, title:'Help with rotas', comments:0,
  updated_at:new Date(now).toISOString() };
const comment = (login:string, body:string, role='NONE') => ({ user:{login,type:'User'}, body, author_association:role });

describe('GitHub issue discovery', () => {
  it('keeps the existing defaults and widens state, authors and projects independently', () => {
    const closed = { ...issue, state:'closed', html_url:url+'1' };
    const other = { ...issue, html_url:'https://github.com/second/.github/issues/1', comments:undefined, updated_at:'yesterday' };
    const bot = { ...issue, html_url:url+'2', user:{type:'Bot'} };
    const all = { ...profile, github:{projects:[],all:true as const,replies:false} };
    const items = [issue,closed,other,bot,{...closed,user:{login:'updates[bot]'}},
      {...issue,pull_request:{}},{...closed,locked:true},{...issue,state:'merged'},
      {...issue,html_url:'https://example.org/rotas/issues/42'}];
    const find = (p: GrowthProfile) => opportunities('github',{items},p,now);
    expect(find(profile).map(i=>i.issue)).toEqual([{state:'open',bot:false,comments:0,updated:now}]);
    expect(find({...profile,criteria:{state:'closed'}}).map(i=>i.url)).toEqual([closed.html_url]);
    expect(find({...profile,criteria:{human:'exclude'}}).map(i=>i.issue?.bot)).toEqual([false,true]);
    const found = find({...all,criteria:{state:'any',human:'ignore'}});
    expect(found.map(i=>i.url)).toEqual([url,closed.html_url,other.html_url,bot.html_url,closed.html_url]);
    expect(found[2]?.issue).toEqual({state:'open',bot:false});
    expect(found[4]?.issue).toMatchObject({state:'closed',bot:true});
  });

  it('leaves bad counts unknown and never treats an unknown author type as proof of a human', () => {
    const items = [-1,2.5,'1',null].map(comments=>({...issue,comments}));
    for (const item of opportunities('github',{items},profile,now)) expect(item.issue).not.toHaveProperty('comments');
    const deleted = {items:[{...issue,user:null}]};
    expect(opportunities('github',deleted,{...profile,criteria:{human:'require'}},now)).toEqual([]);
    const [saved] = opportunities('github',deleted,{...profile,criteria:{human:'prefer'}},now);
    expect(evaluateCriteria(saved!,{human:'prefer'},now)).toMatchObject({accepted:true,bonus:0});
    expect(evaluateCriteria(saved!,{human:'require'},now).accepted).toBe(false);
    expect(evaluateCriteria(saved!,{human:'exclude'},now).accepted).toBe(false);
  });
});

describe('Recent GitHub comments', () => {
  it('takes no address, query, pull request or path step from an unrecognized link', async () => {
    const get = vi.fn();
    for (const bad of [api,url+'?page=3',url+'#reply',url+'/',url.replace('/42','/0'),url.replace('issues','pull'),
      url.replace('github.com','github.com.example.org'),url.replace('github.com','me@github.com'),url.replace('https:','http:'),
      url.replace('github.com','github.com:443'),url.replace('rotas.js','..'),url.replace('rotas.js','a%2fb'),
      url.replace('rotas.js','x/../y'),url.replace('rotas.js','x\\y')]) {
      await expect(readIssueComments(bad,get)).rejects.toThrow();
      expect(opportunities('github',{items:[{...issue,html_url:bad}]},{...profile,github:{projects:[],all:true,replies:false}},now)).toEqual([]);
    }
    expect(get).not.toHaveBeenCalled();
  });

  it('joins a short last page to its predecessor and considers only the last ten, including evidence outside the excerpts', async () => {
    const earlier = Array.from({length:10},(_,i)=>comment('reader','Reply '+(i+21)));
    earlier[0] = comment('mine','Older than ten','OWNER');
    earlier[1] = comment('ari','That fixed it for me!');
    const get = vi.fn(async (address:string) => ({
      data:address===api ? {...issue,comments:31} : address.endsWith('page=4') ? [comment('reader','Reply 31')] : earlier,
      paginated:true,
    }));
    const raw = await readIssueComments(url,get);
    expect(get.mock.calls.flat()).toEqual([api,api+'/comments?per_page=10&page=4',api+'/comments?per_page=10&page=3']);
    expect(raw.comments).toHaveLength(10);
    expect(issueComments(raw,'mine')).toEqual({text:'Reply 31\nReply 30\nReply 29\nReply 28',partial:true,solved:true});
  });

  it('never infers absence from a changing count, pagination, missing details or a failed read', async () => {
    const data = [comment('friend','Hello')];
    for (const [count,paginated] of [[2,false],[1,true]] as const) {
      const raw = await readIssueComments(url,async address => ({data:address===api?{...issue,comments:count}:data,paginated}));
      expect(issueComments(raw,'me')).toEqual({text:'Hello',partial:true});
    }
    expect(issueComments({author:'ari',comments:[null,...data]},'me')).toEqual({text:'Hello',partial:true});
    expect(()=>issueComments({message:'failed'})).toThrow();
    for (const wrong of [{...issue,html_url:url+'8'},{...issue,comments:'10'},{...issue,locked:true},{...issue,pull_request:{}}]) {
      const get = vi.fn(async()=>({data:wrong,paginated:false}));
      await expect(readIssueComments(url,get)).rejects.toThrow();
      expect(get).toHaveBeenCalledTimes(1);
    }
    for (const wrong of [{message:'not an array'},Array(11).fill(data[0])])
      await expect(readIssueComments(url,async address=>({data:address===api?issue:wrong,paginated:false}))).rejects.toThrow();
  });

  it('matches the campaign login locally and counts project roles, not mentions, contributors or bots', () => {
    for (const role of ['OWNER','MEMBER','COLLABORATOR']) {
      const comments = [comment('Me','<b>Hello</b>',role)];
      expect(issueComments({comments,author:'ari'},'mE')).toEqual({text:'Hello',maintainer:true,contacted:true,solved:false});
      expect(issueComments({comments,partial:true},'me')).toEqual({text:'Hello',maintainer:true,contacted:true,partial:true});
    }
    const comments = [comment('other','@me fixed it','CONTRIBUTOR'),comment('ci[bot]','Fixed.','MEMBER')];
    expect(issueComments(comments,'me')).toEqual({text:'Fixed.\n@me fixed it',maintainer:false,contacted:false});
    expect(issueComments(comments)).not.toHaveProperty('contacted');
    expect(issueComments({author:'ari',comments:[{user:{login:'other'},body:'Hello'}]})).not.toHaveProperty('maintainer');
  });

  it('requires an explicit confirmation from the opener and distinguishes quoted, negative and tentative replies', () => {
    const solved = (body:string,who='ari') => issueComments({author:'Ari',comments:[comment(who,body,'OWNER')]})?.solved;
    for (const yes of ['That fixed it for me!', 'This solved my problem. Thank you.', 'That worked, thanks!',
      'I can confirm this is fixed.', 'Resolved!', 'Works now.']) expect(solved(yes),yes).toBe(true);
    for (const no of ['Thanks!','Try this fix.','Not fixed','Is this fixed?', 'This worked, but it broke again.',
      '> That worked!\nThanks.', '~~~\nSolved!\n~~~', 'It still fails.', 'I thought it worked.'])
      expect(solved(no),no).toBe(false);
    expect(solved('That fixed it!','project-owner')).toBe(false);
  });
});
