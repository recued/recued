import {randomUUID} from 'node:crypto';
import {
  growthStandoutLimits as limits, growthStandoutMetrics, type GrowthStandoutChange,
  type GrowthStandoutInput, type GrowthStandoutView, type GrowthProfile,
} from '@recued/contracts';
import {feedAddress} from '../http-toolkit/public-feed.js';
import type {GrowthBook} from './growth-checks.js';
import {integer, invalid, link, text} from './growth-sources.js';
import {fields} from './resolve-request.js';

const xHost=/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/;
function post(url:string,publisher:string) {
  let address:URL;
  // Reuse the local public-address checks only. No fetch or DNS lookup.
  try { address=new URL(link(feedAddress(url))); }
  catch { return invalid('Enter a public HTTPS post link without sign-in details.'); }
  if (address.port || address.pathname==='/') return invalid('Link to a specific public post.');
  address.hostname=address.hostname.replace(/\.$/,'');
  if (xHost.test(address.hostname)) {
    const m=/^\/([a-z0-9_]{1,15})\/status(?:es)?\/([1-9]\d{0,19})(?:\/(?:photo|video)\/\d+)?\/?$/i.exec(address.pathname);
    if (!m || m[1]!.toLowerCase()==='i') return invalid('Use the X post link with the publisher’s username.');
    const handle=m[1]!.toLowerCase();
    if (publisher!=='' && text(publisher,80,'the publisher').replace(/^@/,'').toLowerCase()!==handle)
      return invalid('The publisher must match the account in the post link.');
    return {url:'https://x.com/'+handle+'/status/'+m[2],publisher:'@'+handle};
  }
  return {url:address.href,publisher:text(publisher,80,'the publisher')};
}

// A public X post ID identifies the post even across share URLs and name changes.
// Do not parse IDs as numbers. They commonly exceed the safe integer range.
function postKey(url:string) {
  const address=new URL(url);
  if (address.hostname==='x.com') return 'x/'+address.pathname.split('/').pop();
  address.searchParams.sort();
  return address.href;
}

function observation(input:GrowthStandoutInput):GrowthStandoutInput {
  fields(input,['url','publisher','metric','ageHours','count','prior','lesson']);
  if (typeof input.metric!=='string' || !Object.hasOwn(growthStandoutMetrics,input.metric))
    return invalid('Choose one visible count for all the posts.');
  if (!Array.isArray(input.prior) || input.prior.length<limits.min || input.prior.length>limits.max)
    return invalid(`Enter counts for ${limits.min} to ${limits.max} distinct earlier posts.`);
  const count=(n:unknown)=>integer(n,0,limits.count,'a whole count');
  return {
    ...post(input.url,input.publisher),metric:input.metric,
    ageHours:integer(input.ageHours,1,limits.ageHours,'the age in hours'),
    count:count(input.count),prior:Array.from(input.prior,count),
    lesson:input.lesson===''?'':text(input.lesson,limits.lesson,'a private note'),
  };
}

export function change(b:GrowthBook,p:GrowthProfile,_now:number,_reads:boolean,x:GrowthStandoutChange):void {
  if (!p.review || !b.desk) return invalid('Choose a daily review campaign.');
  const posts=b.desk.standout?.posts??[];
  if (x?.kind==='remove') {
    fields(x,['kind','id']);
    if (!posts.some(item=>item.id===x.id)) return invalid('Choose a saved post in this campaign.');
    b.desk.standout={posts:posts.filter(item=>item.id!==x.id)};
    return;
  }
  if (x?.kind!=='save') return invalid('Choose a post comparison action.');
  fields(x,['kind','id','input','comparable']);
  if (x.comparable!==true) return invalid('Confirm the same publisher, metric and age for distinct posts.');
  if (x.id!==undefined && !posts.some(item=>item.id===x.id)) return invalid('Choose a saved post in this campaign.');
  if (!x.id && posts.length>=limits.posts) return invalid(`Keep up to ${limits.posts} comparisons. Remove one first.`);
  const input=observation(x.input);
  const key=postKey(input.url);
  if (posts.some(item=>item.id!==x.id && postKey(item.url)===key))
    return invalid('This post is already saved. Edit its comparison instead.');
  b.desk.standout={posts:[{...input,id:x.id??randomUUID()},...posts.filter(item=>item.id!==x.id)]};
}

export function present(b:GrowthBook,_p:GrowthProfile,_now:number,_reads:boolean):GrowthStandoutView {
  return {posts:(b.desk?.standout?.posts??[]).map(item=>{
    // Equal counts on distinct posts are separate observations. Never include
    // this post in its own baseline or combine samples across examples.
    const sample=[...item.prior].sort((a,b)=>a-b);
    const mid=Math.floor(sample.length/2);
    const median=sample.length%2 ? sample[mid]! : (sample[mid-1]!+sample[mid]!)/2;
    const lower=sample.filter(n=>n<item.count).length;
    const tied=sample.filter(n=>n===item.count).length;
    return {...item,median,lower,tied};
  })};
}
