import {
  isPrivateHost, type GrowthCompanyFilters, type GrowthCompanyPreview, type GrowthCompanySearch,
} from '@recued/contracts';
import type { ExecuteRequest, ExecuteResponse } from '../types.js';
import { assess, type GrowthCompanyCandidate } from './growth-company-evidence.js';
import { invalid, integer, text } from './growth-sources.js';
import { fields } from './resolve-request.js';

/** Bound to the paired owner and installed connection by the host. No vendor credentials here. */
export interface GrowthCompanySearchDeps {
  now?:()=>number;
  unavailable?:()=>string|undefined;
  execute?:(request:Pick<ExecuteRequest,'recipe'|'config'>)=>Promise<ExecuteResponse>;
}

// Use the same host for a seed, a provider result and local deduplication.
function domain(raw:string) {
  const host=raw.toLowerCase().replace(/\.$/,'').replace(/^www\./,'');
  if (host.length>253 || isPrivateHost(host) || !/\.[a-z][a-z0-9-]*$/.test(host)
    || !host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return;
  return host;
}

function readFilters(raw:unknown):GrowthCompanyFilters {
  const input=fields(raw,['industry','location','minEmployees','maxEmployees','technology','excludeDomain']);
  const f:GrowthCompanyFilters={};
  for (const key of ['industry','location','technology'] as const) {
    if (input[key]===undefined) continue;
    const term=text(input[key],100,'a short filter for '+key).normalize('NFC');
    if (/[\p{Cc}\p{Bidi_Control}{}]/u.test(term) || !/[\p{L}\p{N}]/u.test(term))
      return invalid('Use a single line of plain text for each company filter.');
    f[key]=term;
  }
  for (const key of ['minEmployees','maxEmployees'] as const) {
    if (input[key]!==undefined) f[key]=integer(input[key],1,100_000_000,'a staff count');
  }
  if (f.minEmployees && f.maxEmployees && f.minEmployees>f.maxEmployees)
    return invalid('The minimum staff count must be at most the maximum.');
  if (!Object.keys(f).length) return invalid('Enter at least one company filter.');
  if (input.excludeDomain!==undefined)
    f.excludeDomain=domain(text(input.excludeDomain,253,'a company domain')) ?? invalid('Choose a public company domain to exclude.');
  return f;
}

const provider='Apollo · Company Search';
const setup='Install the Apollo pack and connect an Apollo account with Company Search access.';
function plan(raw:unknown,deps:GrowthCompanySearchDeps) {
  const filters=readFilters(raw);
  const {industry,location,minEmployees,maxEmployees,technology,excludeDomain}=filters;
  const args:Record<string,string[]>={};
  const queries:string[]=[];
  const warnings=['Apollo charges per page. This search requests the first page only, up to 100 companies.',
    'This sample uses Apollo records. Missing details stay unknown. Website links use the reported host over HTTPS. The search does not visit company sites.'];
  const add=(key:string,label:string,value:string)=>{
    args['query.'+key+'[]']=[value];
    queries.push(label+' · '+value);
  };
  if (industry) {
    add('q_organization_keyword_tags','Industry keyword',industry);
    warnings.push('Apollo searches for a related keyword. An industry match needs evidence in the result.');
  }
  if (location) add('organization_locations','Headquarters',location);
  if (minEmployees || maxEmployees) {
    add('organization_num_employees_ranges','Employees',`${minEmployees??1},${maxEmployees??100_000_000}`);
    warnings.push('Apollo staff counts are estimates. A range in the search does not confirm a company’s headcount.');
  }
  if (technology) {
    const uid=technology.toLowerCase().replace(/[. ]/g,'_');
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(uid))
      return invalid('Use an Apollo technology ID such as hubspot or google_analytics.');
    add('currently_using_any_of_technology_uids','Technology ID',uid);
    warnings.push('Use a technology ID supported by Apollo. Using a tool does not establish that a company implements it for customers.');
  }
  if (excludeDomain) warnings.push('The example domain is excluded locally.');
  const unavailable=deps.execute ? deps.unavailable?.() : setup;
  const view:GrowthCompanyPreview={filters,provider,queries,warnings,...(unavailable && {unavailable})};
  return {view,args};
}

export function preview(filters:GrowthCompanyFilters,deps:GrowthCompanySearchDeps):GrowthCompanyPreview {
  return plan(filters,deps).view;
}

// The existing Apollo workflows search account and contact records, not companies.
// A single read through the installed pack still goes through ordinary admission.
// D-437: without from/pages the catalog automatically walks subsequent paid pages.
function request(args:Record<string,string[]>) {
  return {recipe:{
    recipe_id:'find-audience-companies',version:1,ttl:0,
    metadata:{name:'Find companies in Apollo',description:'Read one page of companies.',author:'recued',supported_platforms:['server']},
    depends_on:['recued-core.apollo'],variables:{},prefetch_steps:[],
    steps:[{id:'companies',op:'recued-core.apollo.organization.search',cache:'fresh',from:'',pages:1,args}],
    output:{render:[{type:'json',source:'step.companies'}]},
  }};
}

const record=(value:unknown):Record<string,unknown> =>
  value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
// Don't truncate a name, fact or sentence into a different one.
const clean=(raw:unknown,max=100) => typeof raw==='string' && raw.length<=max ? raw
  .replace(/<[^<>]*>/g,' ').replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu,' ').trim() : '';

// Only the public organization fields. In particular, never read accounts, contacts,
// email addresses or notes. The website is a reference in Apollo's record, not a fetch.
function candidate(raw:unknown):(GrowthCompanyCandidate & {site:string})|undefined {
  const r=record(raw);
  const name=clean(r.name);
  const primary=typeof r.primary_domain==='string' && domain(r.primary_domain);
  if (r.primary_domain && !primary) return;
  let website:URL;
  try {
    const href=r.website_url ?? (primary && 'https://'+primary);
    if (typeof href!=='string' || href.length>500 || !/^https?:\/\//i.test(href) || /[\s\\]/u.test(href)) return;
    website=new URL(href);
  } catch {return;}
  const site=domain(website.hostname);
  if (!site || website.port || website.username || website.password || !name || name.includes('@')) return;
  const location=[r.city,r.state,r.country].map(x=>clean(x,70)).filter(Boolean).join(', ');
  const count=r.estimated_num_employees;
  const stack=Array.isArray(r.current_technologies) ? r.current_technologies : r.technology_names;
  const technologies=Array.isArray(stack) ? stack.slice(0,100).map(x=>clean(typeof x==='string'?x:record(x).name)).filter(Boolean) : [];
  return {site,name,domain:primary || site,sources:[{
    origin:'directory', url:'https://'+website.hostname+'/', title:name, text:clean(r.short_description,3000),
    industry:clean(r.industry),location,technologies,
    ...(typeof count==='number' && Number.isSafeInteger(count) && count>0 && count<=100_000_000 && {employees:count}),
  }]};
}

// Do not forward a raw provider error, which can include account details and query strings.
function failed(error:unknown):never {
  const e=record(Array.isArray(error)?error[0]:error);
  const details=record(e.details);
  const message=[e.status,e.statusCode,e.code,e.message,details.status].filter(x=>typeof x==='string'||typeof x==='number').join(' ');
  // A saved step error can retain the adapter message without the byte limit in details.
  if (typeof details.max_bytes==='number' || /response exceeded the \d+-byte body limit/i.test(message))
    return invalid('The Apollo response was too large. Narrow the filters before starting another search.');
  if (/\b(429|402)\b|quota|rate.limit|too many requests|credit/i.test(message))
    return invalid('Apollo reached a request or credit limit. Check the account before starting a new search.');
  if (/\b(401|403)\b|forbidden|denied|connection/i.test(message)) return invalid(setup);
  if (/\b(400|422)\b/i.test(message)) return invalid('Apollo declined the search. Check the filters and any technology ID.');
  return invalid('Apollo could not complete the search. Check the connection, permissions and credits before trying again.');
}

export async function search(raw:GrowthCompanyFilters,deps:GrowthCompanySearchDeps,guard:()=>void,
  retain?:(id:string,candidate:GrowthCompanyCandidate)=>void):Promise<GrowthCompanySearch> {
  const {view:{filters,warnings,unavailable},args}=plan(raw,deps);
  if (!deps.execute || unavailable) return invalid(unavailable || setup);
  guard();
  let response:ExecuteResponse;
  try { response=await deps.execute(request(args)); }
  catch (error) {guard(); return failed(error);}
  guard();
  if (response.awaiting_approval) return invalid('This lookup needs approval. Check Approvals before starting another paid search.');
  if (!response.success) return failed(response.errors);
  const rows=record(record(response.output.render[0]?.data).result).organizations;
  if (!Array.isArray(rows)) return invalid('Apollo did not return a company list. Check the search and account permissions.');
  const at=(deps.now??Date.now)();
  const companies:GrowthCompanySearch['companies']=[];
  const seen=new Set<string>();
  let skipped=0, duplicates=0, excluded=0;
  for (const row of rows.slice(0,100)) {
    const c=candidate(row);
    if (!c) {skipped++; continue;}
    const seed=filters.excludeDomain;
    if (seed && [c.domain,c.site].some(h=>h===seed || h.endsWith('.'+seed))) {excluded++; continue;}
    if (seen.has(c.domain) || seen.has(c.site)) {duplicates++; continue;}
    const company=assess(c,filters,at);
    if (!company) {skipped++; continue;}
    seen.add(c.domain).add(c.site);
    retain?.(company.id,c);
    companies.push(company);
  }
  if (skipped) warnings.push('Skipped results without a usable company name or website · '+skipped);
  if (duplicates) warnings.push('Repeated domains omitted · '+duplicates);
  if (excluded) warnings.push('Results from the example domain omitted · '+excluded);
  if (rows.length>100) warnings.push('Only the first 100 results were checked.');
  return {filters,provider,companies,warnings,at};
}
