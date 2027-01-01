import {
  isPrivateHost, type GrowthCompany, type GrowthCompanyChange, type GrowthCompanyEvidence,
  type GrowthCompanyFilters, type GrowthCompanySearch, type GrowthView,
} from '@recued/contracts';
import {e} from '@recued/ui-shared';
import {external} from './growth-daily.js';
import {button} from './growth-setup.js';

// A result is untrusted even when it matches every filter. Use the parsed host as
// the link text so the company name cannot disguise the destination.
function sourceLink(row:GrowthCompanyEvidence) {
  try {
    const url=new URL(row.url);
    const label=row.origin==='directory'?'Website listed by Apollo · ':row.origin==='feed'?'Feed entry · ':'';
    if (url.protocol==='https:' && !isPrivateHost(url.hostname) && !url.username && !url.password)
      return external(url.href,label+url.hostname);
  } catch { /* Keep the evidence visible if its link is missing or malformed. */ }
  return 'Source link unavailable';
}

const field=(name:string,label:string,value:string|undefined,hint:string) =>
  `<label>${label}<input name="company-${name}" maxlength="100" value="${e(value??'')}" placeholder="${e(hint)}" autocomplete="off"></label>`;
const range=(name:string,label:string,value:number|undefined) =>
  `<label>${label}<input name="company-${name}" inputmode="numeric" value="${e(String(value??''))}" placeholder="Any" autocomplete="off"></label>`;

function employees(raw:string) {
  if (!raw) return;
  const n=Number(raw);
  if (!/^[0-9]+$/.test(raw) || n<1 || n>100_000_000)
    throw new Error('Enter a whole number of employees from 1 to 100,000,000 or leave it blank.');
  return n;
}

/** Use the company's supported facts. If the size fits the requested range,
 * keep the bounds so the next search can include teams of nearby sizes. */
export function similar(row:GrowthCompany,filters:GrowthCompanyFilters):GrowthCompanyFilters|undefined {
  if (row.fit==='mismatch') return;
  const {industry,location,technology,employees:count}=row;
  const {minEmployees,maxEmployees}=filters;
  const bounded=minEmployees!==undefined || maxEmployees!==undefined;
  const hasSize=count!==undefined && count>0;
  const reuseRange=bounded && (hasSize ? count>=(minEmployees??1) && count<=(maxEmployees??Infinity)
    : row.fit==='match' && row.evidence.some(x=>x.field==='employees'));
  if (!industry && !location && !technology && !hasSize && !reuseRange) return;
  return {
    excludeDomain:row.domain,
    ...(industry && {industry}), ...(location && {location}), ...(technology && {technology}),
    ...(reuseRange ? {...(minEmployees!==undefined && {minEmployees}),...(maxEmployees!==undefined && {maxEmployees})}
      : hasSize && {minEmployees:count,maxEmployees:count}),
  };
}

function editor(filters:GrowthCompanyFilters,id='') {
  return `<form data-company-form="${e(id)}" autocomplete="off">
    ${filters.excludeDomain?`<p>Recued will exclude <bdi>${e(filters.excludeDomain)}</bdi> and its subdomains.
      Edit or clear any of these filters before searching.</p>`:''}
    <div class="growth-columns">
      ${field('industry','Industry',filters.industry,'CRM agency')}
      ${field('location','Location',filters.location,'United States')}
    </div>
    ${field('technology','Technology',filters.technology,'HubSpot')}
    <div class="growth-columns">
      ${range('min','Minimum employees',filters.minEmployees)}
      ${range('max','Maximum employees',filters.maxEmployees)}
    </div>
    <div class="growth-row">${button('company/preview'+(id?'/'+id:''),'Preview search',true)}</div>
  </form>`;
}

function summary(filters:GrowthCompanyFilters) {
  const {industry,location,technology,minEmployees:min,maxEmployees:max,excludeDomain}=filters;
  const size=min && max ? (min===max?String(min):min+'–'+max) : min?'At least '+min:max?'Up to '+max:'';
  return `<p>${e([industry,location,technology,size && size+' employees'].filter(Boolean).join(' · '))}</p>
    ${excludeDomain?`<small>Similar to <bdi>${e(excludeDomain)}</bdi> · Example excluded</small>`:''}`;
}

const list=(lines:string[])=>lines.length?'<ul>'+lines.map(s=>'<li dir="auto">'+e(s)+'</li>').join('')+'</ul>':'';
const labels={identity:'Company identity',industry:'Industry',location:'Location',employees:'Employees',technology:'Technology',signal:'Activity'};
const fits={match:'Matches the criteria',unknown:'Missing evidence',mismatch:'Doesn’t match'};

function date(at:number,zone:string) {
  return e(new Date(at).toLocaleDateString(undefined,{timeZone:zone,day:'numeric',month:'short',year:'numeric'}));
}

function evidence(rows:GrowthCompanyEvidence[],zone:string) {
  return rows.map(row=>`<div class="growth-note">
      <b>${labels[row.field]}</b><p dir="auto">${e(row.value)}</p>
      <small>${sourceLink(row)}${row.published!==undefined?' · Published or updated '+date(row.published,zone):''}
        · Checked ${date(row.observed,zone)}</small>
    </div>`).join('');
}

function result(row:GrowthCompany,filters:GrowthCompanyFilters,saved:boolean,zone:string) {
  const {id,name,domain,industry,location,employees,technology,decision}=row;
  const facts=[industry,location,technology].filter(Boolean);
  if (employees!==undefined && row.fit!=='mismatch') facts.push(employees+' employees reported');
  const signals=row.evidence.filter(x=>x.field==='signal');
  const sources=row.evidence.filter(x=>x.field!=='signal');
  const factors=similar(row,filters);
  const controls=decision ? `<strong>${decision==='keep'?'Kept':'Dismissed'}</strong>`+button('company/reset/'+id,'Undo')
    : button('company/keep/'+id,'Keep')+button('company/dismiss/'+id,'Dismiss');
  return `<section aria-label="${e(name)}">
    <div class="growth-between"><h4 dir="auto">${e(name)}</h4><strong>${fits[row.fit]}</strong></div>
    <small><bdi>${e(domain)}</bdi></small>
    ${facts.length?`<p><strong>Matched</strong> · ${e(facts.join(' · '))}</p>`:''}
    ${row.fit==='mismatch' && employees!==undefined?`<p>Reported size · ${e(String(employees))} employees</p>`:''}
    ${list(row.reasons)}
    ${sources.length?`<details><summary>Check the evidence · ${sources.length}</summary>${evidence(sources,zone)}</details>`:''}
    ${signals.length?`<details><summary>Public activity · ${signals.length}</summary>
      <p>Use these signals to decide what to research.</p>${evidence(signals,zone)}</details>`:''}
    ${row.checkedFeed?`<p>Company feed checked on ${date(row.checkedFeed.at,zone)} · ${row.checkedFeed.items} entries reviewed</p>`:''}
    ${saved || row.fit==='mismatch' || row.checkedFeed?'':`<details>
      <summary>Check a company feed</summary>
      <p>Enter a public RSS or Atom address on <bdi>${e(domain)}</bdi>. Recued will request this address once.
      It sends no campaign details and opens no article links. Review the evidence before saving.</p>
      <label>Public feed address<input type="url" data-check-feed="${e(id)}" autocomplete="off" maxlength="500"
        placeholder="https://${e(domain)}/feed"></label>
      ${button('company/verify/'+id,'Read this feed')}
    </details>`}
    ${factors?`<details><summary>Find similar</summary>${editor(factors,id)}</details>`:''}
    ${saved?`<div class="growth-row">${controls}</div>`:''}
  </section>`;
}

function results(search:GrowthCompanySearch,saved:boolean,zone:string) {
  const rows=search.companies;
  const count=(fit:GrowthCompany['fit'])=>rows.filter(c=>c.fit===fit).length;
  return `<div class="growth-note">
    <div class="growth-between"><h3>${saved?'Saved companies':'Search results'}</h3>
      <small>${e(search.provider)} · ${date(search.at,zone)}</small></div>
    ${summary(search.filters)}
    ${rows.length?`<strong>${count('match')} matched · ${count('unknown')} uncertain · ${count('mismatch')} didn’t match</strong>
      <small>Counts cover this sample only. Buying intent is unknown.</small>`
      :'<p>No companies to review. Try a broader industry or leave a filter blank.</p>'}
    ${search.warnings.length?`<details><summary>Search limits and omissions</summary>${list(search.warnings)}</details>`:''}
  </div>`;
}

/** Search and Save use separate, single-use server tokens. The HTML never contains either. */
export function render(v:GrowthView):string {
  const view=v.companies;
  if (!view) return '';
  const {preview,sample,saved,token}=view;
  if (preview) {
    const {provider,filters,queries,warnings,unavailable}=preview;
    const ready=!unavailable && token && queries.length;
    return `<section>
      <h3>Review the search</h3>
      ${summary(filters)}
      ${unavailable?`<p>${e(unavailable)}</p>`:''}
      ${queries.length?`<div class="growth-note"><strong>Search terms for ${e(provider)}</strong>
        ${list(queries)}</div>`:''}
      ${list(warnings)}
      <div class="growth-row">${ready?button('company/search','Run search',true):''}
        ${button('company/back','Cancel')}</div>
    </section>
    <details${ready?'':' open'}><summary>Edit criteria</summary>${editor(filters)}</details>`;
  }
  const search=sample??saved;
  if (!search) return `<section><h3>Find companies</h3>
    <p>Enter at least one filter. Preview what the search service will receive before you send it.
    Your campaign settings and schedule stay the same.</p>${editor({})}</section>`;
  const save=button('company/save','Save results',true);
  const actions=sample?`${search.companies.length?'<p>This sample is temporary. Save it before starting another search if you want to keep or dismiss companies.</p>':''}
    ${!token||!search.companies.length?'':saved?`<details><summary>Replace saved results</summary>
      <p>This replaces the earlier list and its decisions.</p>${save}</details>`:save}
    ${button('company/back','Discard sample')}`:
    `<details><summary>Remove saved results</summary><p>This removes the companies, their decisions and any app access to this list.</p>
      ${button('company/clear','Remove list')}</details>`;
  const zone=v.profile?.zone??'UTC';
  return `${results(search,!sample,zone)}
    <div class="growth-row">${actions}</div>
    <details><summary>New search</summary>${editor({...search.filters,excludeDomain:undefined})}</details>
    ${search.companies.map(c=>result(c,search.filters,!sample,zone)).join('')}`;
}

function criteria(root:HTMLElement,id:string,excludeDomain?:string):GrowthCompanyFilters {
  const form=[...root.querySelectorAll<HTMLElement>('[data-company-form]')].find(el=>el.dataset.companyForm===id);
  if (!form) throw new Error('Open the search form again.');
  const value=(key:string)=>form.querySelector<HTMLInputElement>('[name="company-'+key+'"]')!.value.trim();
  const industry=value('industry'),location=value('location'),technology=value('technology');
  const minEmployees=employees(value('min')),maxEmployees=employees(value('max'));
  if (minEmployees && maxEmployees && minEmployees>maxEmployees)
    throw new Error('The minimum employee count cannot exceed the maximum.');
  if (!industry && !location && !technology && !minEmployees && !maxEmployees)
    throw new Error('Enter at least one company filter.');
  return {...(industry && {industry}),...(location && {location}),...(technology && {technology}),
    ...(minEmployees && {minEmployees}),...(maxEmployees && {maxEmployees}),...(excludeDomain && {excludeDomain})};
}

export function read(content:HTMLElement,v:GrowthView,kind:string,id=''):GrowthCompanyChange {
  const view=v.companies;
  if (!view) throw new Error('Reload this campaign to check company research access.');
  const {sample,saved,preview,token}=view;
  if (kind==='preview') {
    const search=sample??saved;
    const seed=search?.companies.find(c=>c.id===id);
    if (id && (!seed || !search || preview || !similar(seed,search.filters)))
      throw new Error('Choose a company from the current results.');
    return {kind,filters:criteria(content,id,seed?.domain??preview?.filters.excludeDomain)};
  }
  if(kind==='verify' && token && sample?.companies.some(c=>c.id===id && !c.checkedFeed && c.fit!=='mismatch')) {
    const feed=[...content.querySelectorAll<HTMLInputElement>('[data-check-feed]')]
      .find(el=>el.dataset.checkFeed===id)?.value.trim();
    if(!feed) throw new Error('Enter the public company feed address.');
    return {kind,token,id,feed};
  }
  if (kind==='search' && token && preview?.queries.length && !preview.unavailable) {
    const displayed=preview.filters;
    const current=criteria(content,'',displayed.excludeDomain);
    if (current.industry!==displayed.industry || current.technology!==displayed.technology ||
        current.location!==displayed.location || current.minEmployees!==displayed.minEmployees ||
        current.maxEmployees!==displayed.maxEmployees)
      throw new Error('Your criteria changed. Preview the search again before running it.');
    return {kind,token};
  }
  if (!preview && sample?.companies.length && token && kind==='save') return {kind,token};
  if (!preview && !sample && saved) {
    if (kind==='clear') return {kind};
    if ((kind==='keep'||kind==='dismiss'||kind==='reset') && saved.companies.some(c=>c.id===id))
      return {kind,id};
  }
  throw new Error('Reload this campaign and review the current results before continuing.');
}
