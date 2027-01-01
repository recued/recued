import { describe, expect, it } from 'vitest';
import { growthRejections, RpcError, type GrowthCase, type GrowthProfile } from '@recued/contracts';
import type { GrowthBook } from '../growth-checks.js';
import { dailyReview } from '../growth-daily.js';
import { decideFind, deskFinds } from '../growth-desk.js';

const now=Date.parse('2026-12-29T09:00Z');
const profile:GrowthProfile={
  review:{goal:'conversations',capacity:1}, business:'Private company', website:'https://example.org',
  topics:['rostering'], audience:'Hotels', competitors:[], voice:'Private style', evidence:[],
  sources:['github','feed'], github:{projects:['hotel/rota'],replies:false}, feeds:['https://news.example/owner-feed'],
  channels:['reply'], model:'off', daily_calls:0, daily_tokens:0, time:'09:00', zone:'UTC',
  responses:false, plan:false, performance:false,
};
function find(id:string, fields:Partial<GrowthCase>={}):GrowthCase {
  return {id, source:'github', url:'https://github.com/hotel/rota/issues/'+id,
    title:'Rostering for hotels?', excerpt:'Can we swap shifts?', published:now-1000,
    issue:{state:'open',bot:false,discussion:{text:'Private account match',contacted:true}},
    opened:now, score:60, reasons:['Private topic'], events:[], watching:false, updates:[], drafts:[], ...fields};
}
function book(...cases:GrowthCase[]):GrowthBook {
  return {revision:3, profile, mode:'manual', usage:{day:'2026-12-29',calls:0,tokens:0},
    shares:[{contract_id:'private-contract',access:'decide'}], next:{}, cases, seen:[], history:[], baseline:{},
    desk:{work:[],blocked:[],muted:[]}};
}

describe('Marketing Desk public finds',()=>{
  it('projects every eligible group in review order, with only public fields and independent group lists',()=>{
    const first=find('1',{sorted:{pile:'make',why:'Private suggestion'}});
    const second=find('2',{source:'feed',feed:profile.feeds![0],url:'https://north.example/rota?utm_source=private',published:undefined});
    const other=find('3',{source:'feed',feed:profile.feeds![0],url:'https://south.example/rota',separate:true});
    const b=book(other,second,first);
    const before=structuredClone(b);
    expect(dailyReview(b,profile,now,true).groups.map(g=>g.shortlist)).toEqual([true,false]);
    const rows=deskFinds(b,profile,now);
    expect(rows).toStrictEqual([
      {id:'1',source:'github',url:first.url,title:first.title,excerpt:first.excerpt,published:first.published,group:['1','2']},
      {id:'2',source:'feed',url:'https://north.example/rota',title:second.title,excerpt:second.excerpt,group:['1','2']},
      {id:'3',source:'feed',url:other.url,title:other.title,excerpt:other.excerpt,published:other.published,group:['3']},
    ]);
    rows[0]!.group.pop();
    expect(rows[1]!.group).toEqual(['1','2']);
    expect(b).toEqual(before);
  });

  it('keeps the selected member first, reserves its peers once and enforces weekly capacity',()=>{
    const b=book(find('1'),find('2'),find('3',{separate:true}));
    decideFind(b,profile,now,'2','keep');
    expect(b.desk!.work).toMatchObject([{cases:['2','1'],kept:now}]);
    expect(deskFinds(b,profile,now).map(c=>c.id)).toEqual(['3']);
    expect(()=>decideFind(b,profile,now,'1','answered')).toThrow(RpcError);
    expect(()=>decideFind(b,profile,now,'2','keep')).toThrow(RpcError);
    expect(()=>decideFind(b,profile,now,'3','keep')).toThrow(RpcError);
    expect(b.desk!.work).toHaveLength(1);
    decideFind(b,profile,now,'3','expertise');
    expect(b.cases[2]!.feedback).toEqual({kind:'wrong',reason:'expertise'});
  });

  it('applies a rejection to just that find and keeps the other group member available',()=>{
    for (const reason of Object.keys(growthRejections)) {
      const b=book(find('1'),find('2'));
      decideFind(b,profile,now,'1',reason);
      expect(b.cases[0]!.feedback).toEqual({kind:'wrong',reason});
      expect(deskFinds(b,profile,now).map(c=>c.group)).toEqual([['2']]);
      expect(()=>decideFind(b,profile,now,'1','keep')).toThrow(RpcError);
      expect(b.desk!.work).toEqual([]);
    }
  });

  it('withholds the whole group when Keep would also reserve a private case',()=>{
    for (const peer of [
      find('2',{source:'owner'}),find('2',{watching:true}),
      find('2',{conversation:{state:'promised',note:'Private promise',history:[]}}),
      find('2',{drafts:[{author:'owner',title:'Private',text:'Unsent',channel:'reply',at:now,evidence:[]}]}),
    ]) {
      const b=book(find('1'),peer,find('3',{separate:true}));
      expect(dailyReview(b,profile,now,true).groups.some(g=>g.cases.length===2)).toBe(true);
      expect(deskFinds(b,profile,now).map(c=>c.id)).toEqual(['3']);
      expect(()=>decideFind(b,profile,now,'1','keep')).toThrow(RpcError);
      expect(()=>decideFind(b,profile,now,'2','commercial')).toThrow(RpcError);
      expect(b.desk!.work).toEqual([]);
      expect(peer.feedback).toBeUndefined();
    }
  });

  it('rechecks eligibility at decision time, even if another campaign blocked the project or time passed',()=>{
    const p={...profile,criteria:{createdDays:1}};
    const b=book(find('1'));
    expect(deskFinds(b,p,now)).toHaveLength(1);
    expect(()=>decideFind(b,p,now+86400000,'1','keep')).toThrow(RpcError);
    b.desk!.otherBlocks=[{domain:'github.com/hotel/rota',campaign:'Private campaign'}];
    expect(deskFinds(b,p,now)).toEqual([]);
    expect(()=>decideFind(b,p,now,'1','audience')).toThrow(RpcError);
    expect(b.cases[0]!.feedback).toBeUndefined();
    expect(b.desk!.work).toEqual([]);
  });

  it('does not open a second way into owner history, existing work, research or filtered cases',()=>{
    const b=book(find('1',{events:[{at:now,kind:'result',note:'Owner note'}]}),find('2',{dismissed:now}),
      find('3',{follow_up:now+1000}),find('4',{feedback:{kind:'covered'}}),find('5',{updates:[{id:'a',text:'New',url:'https://example.org/'}]}),
      find('6'),find('7',{separate:true}),find('8',{title:'Rostering with payroll'}),find('9',{source:'hn'}),
      find('10',{url:'https://github.com/private/rota/issues/3'}),find('11',{title:'Unrelated',excerpt:''}));
    b.desk!.work.push({id:'closed',cases:['6'],kept:now,closed:now});
    b.desk!.research=[{id:'7',url:b.cases[6]!.url,title:'Rostering',quote:'Rostering',category:'problem',found:now,note:'Private'}];
    b.desk!.muted.push('payroll');
    b.desk!.archive=[find('12')];
    b.desk!.aside=[find('13')];
    const before=structuredClone(b);
    expect(deskFinds(b,profile,now)).toEqual([]);
    for (const c of [...b.cases,...b.desk!.archive,...b.desk!.aside])
      expect(()=>decideFind(b,profile,now,c.id,'nothing')).toThrow(RpcError);
    expect(b).toEqual(before);
  });

  it('bounds plain public text without splitting a character and drops groups with unsafe addresses',()=>{
    const title='Rostering '+'a'.repeat(169);
    const visible=find('1',{separate:true,title:'<b>'+title+'🦊</b>',published:Number.MAX_VALUE,
      excerpt:'\u202eFirst\u0000  second\n'+'b'.repeat(500)});
    for (const url of ['http://feed.example/x','https://name:password@feed.example/x','https://127.0.0.1/x',
      'https://feed.example/?token=private','https://feed.example/'+'x'.repeat(500),'javascript:void(0)',
      'https://feed.example/?item='+'~'.repeat(195)+'&utm_source=one']) {
      const b=book(visible,find('2'),find('3',{url,source:'feed',feed:profile.feeds![0]}));
      const rows=deskFinds(b,profile,now);
      expect(rows.map(c=>c.id)).toEqual(['1']);
      expect(rows[0]!.title).toBe(title);
      expect(rows[0]!.excerpt).toBe('First second '+'b'.repeat(337));
      expect(rows[0]).not.toHaveProperty('published');
      expect(()=>decideFind(b,profile,now,'2','keep')).toThrow(RpcError);
    }
  });

  it('cannot reserve cases from an older setup or from an ambiguous review',()=>{
    const legacy={...profile,review:undefined};
    const b=book(find('1'));
    expect(deskFinds(b,legacy,now)).toEqual([]);
    expect(()=>decideFind(b,legacy,now,'1','keep')).toThrow(RpcError);
    b.cases.unshift(find('1',{source:'owner',separate:true}));
    expect(deskFinds(b,profile,now)).toEqual([]);
    expect(()=>decideFind(b,profile,now,'1','keep')).toThrow(RpcError);
    expect(b.desk!.work).toEqual([]);
  });

  it('refuses unlisted actions and private or unknown IDs without disclosing them',()=>{
    const b=book(find('1'),find('private',{source:'owner',separate:true}));
    const before=structuredClone(b);
    const message=(id:string,action:unknown)=>{
      try { decideFind(b,profile,now,id,action as string); }
      catch (error) { expect(error).toBeInstanceOf(RpcError); return (error as Error).message; }
      throw new Error('Unexpected decision');
    };
    const missing=message('private-missing','keep');
    expect(missing).not.toMatch(/private/i);
    expect(message('private','keep')).toBe(missing);
    for (const choice of ['toString','__proto__','block','undo','private-input',['answered'],null])
      expect(message('1',choice)).toBe(missing);
    expect(b).toEqual(before);
  });
});
