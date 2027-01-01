import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  growthContactBlocked, type GrowthCompaniesView, type GrowthCompanyChange,
  type GrowthCompanyPreview, type GrowthCompanySearch,
} from '@recued/contracts';
import { excluded } from './growth-daily.js';
import { conflict } from './growth-books.js';
import type { GrowthBook } from './growth-checks.js';
import { preview, search, type GrowthCompanySearchDeps } from './growth-company-search.js';
import { feedAddress, type FeedItem } from '../http-toolkit/public-feed.js';
import { assess, type GrowthCompanyCandidate } from './growth-company-evidence.js';
import { invalid, type GrowthFetch } from './growth-sources.js';
import { fields } from './resolve-request.js';

export type CompanyProvider = GrowthCompanySearchDeps & {
  account?:string;
  binding?:string;
};
type Sample = {sample:GrowthCompanySearch;candidates:Map<string,GrowthCompanyCandidate>};
type Step = {preview:GrowthCompanyPreview;binding?:string} | Sample;
type Ticket = Step & {campaign:string;revision:number;expires:number;owner?:string};
type Present = (latest:GrowthBook)=>GrowthCompaniesView;

export function visibleCompanies(b:GrowthBook, list=b.companies) {
  if (!list || !b.desk) return;
  const desk=b.desk;
  const companies=list.companies.filter(c=>!growthContactBlocked(desk,c.domain)
    && !c.evidence.some(e=>excluded({url:e.url,title:c.name,excerpt:e.value},desk)));
  return {...list,companies,...(companies.length!==list.companies.length && {
    warnings:[...list.warnings,'Blocked or muted results are hidden.'],
  })};
}

export function decideCompany(b:GrowthBook,id:string,kind:string) {
  const c=visibleCompanies(b)?.companies.find(row=>row.id===id);
  if (!c) conflict();
  if (kind==='reset' && c.decision) delete c.decision;
  else if ((kind==='keep' || kind==='dismiss') && !c.decision) c.decision=kind;
  else conflict();
}

// Explicit additional read of one public feed, never the linked pages. Do
// not accept a feed or evidence link on an unrelated host, even via a redirect.
async function companyFeed(fetch:GrowthFetch,check:()=>void,raw:string,domain:string) {
  function sameSite(address:string) {
    try {
      const url=new URL(feedAddress(address));
      return !url.port && !address.includes('?') &&
        (url.hostname===domain || url.hostname.endsWith('.'+domain));
    } catch {return false;}
  }
  if(!sameSite(raw)) return invalid('Enter a public HTTPS feed on the company domain without a query or fragment.');
  check();
  const rows=await fetch('feed',raw,undefined,check).catch(()=>{
    check();
    return invalid('Could not read this company feed. Check the public RSS or Atom address.');
  }) as FeedItem[];
  check();
  const items=rows.filter(row=>sameSite(row.url)).slice(0,19);
  if(!items.length) return invalid('No entries linked to this company site. The sample is unchanged.');
  return items.map(({title,url,excerpt,published})=>({origin:'feed' as const,title,url,text:excerpt,published}));
}

// One bounded, volatile cache per Growth service. Nothing supplied by the
// browser can become saved evidence or override the provider parameters.
export function companyReview(clock:()=>number,fetch:GrowthFetch) {
  const tickets=new Map<string,Ticket>();
  let cleanup:NodeJS.Timeout|undefined;
  function expire() {
    for (const [id,t] of tickets) if (t.expires<=clock()) tickets.delete(id);
    cleanup=tickets.size ? setTimeout(expire,60_000).unref() : undefined;
  }
  function keep(step:Step,campaign:string,b:GrowthBook,owner?:string) {
    for(const [id,t] of tickets) if(t.expires<=clock()) tickets.delete(id);
    if(tickets.size>=12) tickets.delete(tickets.keys().next().value!);
    const token=randomUUID();
    tickets.set(token,{...step,campaign,owner,revision:b.revision,expires:clock()+300_000});
    if(!cleanup) cleanup=setTimeout(expire,300_000).unref();
    return token;
  }
  function take(token:string,campaign:string,b:GrowthBook,owner?:string,consume=true) {
    const t=tickets.get(token);
    if (!t || t.campaign!==campaign || t.owner!==owner || t.revision!==b.revision || t.expires<=clock())
      return invalid('Preview the search again. This review changed, was used or expired.');
    if(consume) tickets.delete(token);
    return t;
  }
  return async (b:GrowthBook,campaign:string,change:GrowthCompanyChange,provider:CompanyProvider,
    canRead:()=>boolean,guard:()=>void,owner?:string):Promise<Present|undefined> => {
    fields(change,['kind','id','filters','token','feed']);
    const {kind}=change;
    const check=()=>{
      guard();
      if (!canRead()) return invalid('Allow public reads in Settings before searching for companies.');
    };
    const plan=(filters:GrowthCompanyPreview['filters'])=>{
      const p=preview(filters,provider);
      if(provider.account) p.provider+=' · '+provider.account;
      if(!canRead()) p.unavailable='Allow public reads in Settings before searching for companies.';
      return p;
    };
    // Another campaign can block a site during either read. Issue the token
    // for exactly what the owner sees, using the same book as the response.
    const offer=(list:GrowthCompanySearch,candidates:Sample['candidates']):Present=>latest=>{
      const sample=visibleCompanies(latest,list);
      if(!sample || latest.revision!==b.revision) conflict();
      if(!sample.companies.length) return {sample};
      const visible=new Set(sample.companies.map(c=>c.id));
      for(const id of candidates.keys()) if(!visible.has(id)) candidates.delete(id);
      return {sample,token:keep({sample,candidates},campaign,b,owner)};
    };
    if (kind==='preview') {
      fields(change,['kind','filters']);
      const p=plan(change.filters);
      return ()=>({preview:p,...(!p.unavailable && {token:keep({preview:p,binding:provider.binding},campaign,b,owner)})});
    }
    if(kind==='verify') {
      fields(change,['kind','token','id','feed']);
      const t=take(change.token,campaign,b,owner,false);
      if(!('sample' in t)) conflict();
      const c=visibleCompanies(b,t.sample)?.companies.find(row=>row.id===change.id);
      const candidate=t.candidates.get(change.id);
      if(!c || c.checkedFeed || c.fit==='mismatch' || !candidate) conflict();
      const additions=await companyFeed(fetch,check,change.feed,c.domain);
      // An error or a bad address leaves the last sample available to save.
      if(tickets.get(change.token)!==t || clock()>=t.expires) conflict();
      const now=clock();
      const checked=assess({...candidate,sources:[...candidate.sources,...additions]},t.sample.filters,now);
      if(!checked) conflict();
      // Do not refresh dates on information that only came from the directory.
      for(const e of checked.evidence) if(e.origin==='directory') e.observed=t.sample.at;
      const row={...checked,id:c.id,checkedFeed:{at:now,items:additions.length}};
      const sample={...t.sample,companies:t.sample.companies.map(item=>item.id===c.id?row:item)};
      tickets.delete(change.token);
      return offer(sample,t.candidates);
    }
    if (kind==='search' || kind==='save') {
      fields(change,['kind','token']);
      const t=take(change.token,campaign,b,owner);
      if (kind==='search') {
        if (!('preview' in t) || t.binding!==provider.binding || !isDeepStrictEqual(plan(t.preview.filters),t.preview))
          return invalid('The search service changed. Check the account and preview your search again.');
        const candidates=new Map<string,GrowthCompanyCandidate>();
        const result=await search(t.preview.filters,provider,check,(id,c)=>candidates.set(id,c));
        check();
        return offer(result,candidates);
      }
      if (!('sample' in t)) conflict();
      if (visibleCompanies(b,t.sample)?.companies.length!==t.sample.companies.length) conflict();
      b.companies=t.sample;
      delete b.companyShares;
    } else if (kind==='clear') {
      fields(change,['kind']);
      if(!b.companies) conflict();
      delete b.companies;
      delete b.companyShares;
    } else {
      fields(change,['kind','id']);
      decideCompany(b,change.id,kind);
    }
  };
}
