import { describe, expect, it } from 'vitest';
import { assess, type GrowthCompanyCandidate } from '../growth-company-evidence.js';

const day = 86_400_000;
const now = Date.UTC(2026,11,30);
const filters = {industry:'CRM agency', location:'United States', minEmployees:10, maxEmployees:50, technology:'HubSpot'};
const domain = 'cedarpine.example';
const url = 'https://'+domain+'/';
const title = 'Cedar Pine';
const listing = {url,title,industry:'CRM agency',location:'Chicago, Illinois, US',employees:24,technologies:['HubSpot']};
const job = {url:url+'jobs', title:'We are hiring a HubSpot developer', published:now-3*day};
type Source = GrowthCompanyCandidate['sources'][number];
const review = (...sources:Source[])=>assess({domain,name:title,sources},filters,now)!;

describe('D-440 · Company evidence',()=>{
  it('backs each match with a source and distinguishes when it was checked from when a role appeared',()=>{
    const company = review(listing,job);
    expect(company).toMatchObject({domain,name:title,fit:'match',industry:'CRM agency',technology:'HubSpot',employees:24});
    for (const field of ['identity','industry','location','employees','technology'])
      expect(company.evidence).toContainEqual(expect.objectContaining({field,url,observed:now}));
    expect(company.evidence.find(e=>e.field==='employees')).not.toHaveProperty('published');
    expect(company.evidence.filter(e=>e.field==='signal')).toEqual([
      {field:'signal',url:job.url,value:job.title,published:job.published,observed:now},
    ]);
    expect(review(listing).fit).toBe('match');
    expect(review({...listing,technologies:undefined},job).fit).toBe('unknown');
    expect(company.reasons.join(' ')).not.toMatch(/wants|intends|willing|buyer/i);
  });

  it('leaves missing, malformed and unrelated figures unknown, even if the provider filtered by size',()=>{
    for (const employees of [undefined,0,-1,NaN,10.5,Number.MAX_SAFE_INTEGER+1]) {
      const company = review({...listing,employees,text:'We help clients with 30 employees. Projects for 50 customers.'});
      expect(company.fit).toBe('unknown');
      expect(company.employees).toBeUndefined();
      expect(company.reasons.join(' ')).toMatch(/staff|employee/i);
    }
    for (const count of [10,50]) expect(review({...listing,employees:count}).fit).toBe('match');
    for (const count of [9,51]) expect(review({...listing,employees:count}).fit).toBe('mismatch');
  });

  it('holds back facts and activity when a name or website belongs to another company',()=>{
    const other = 'Northgate Industries';
    const mismatch = assess({domain,name:other,sources:[{...listing,title:other},job]},filters,now)!;
    expect(mismatch.fit).toBe('mismatch');
    expect(mismatch.reasons.join(' ')).toMatch(/name/i);
    expect(mismatch.evidence.map(e=>e.field)).toEqual(['identity']);
    expect(mismatch.employees).toBeUndefined();
    expect(review({...listing,url:'https://cedarpine.example.someone-else.example/'}).fit).toBe('mismatch');
    expect(assess({domain,sources:[{...listing,title:'Company overview'}]},filters,now)?.fit).toBe('unknown');
  });

  it('keeps the words that were reported instead of filling in private search wording',()=>{
    const company = assess({domain,name:title,sources:[listing]},{
      ...filters,industry:'CRM - agencies',technology:'hUbSpOt',
    },now)!;
    expect(company).toMatchObject({fit:'match',industry:'CRM agency',technology:'HubSpot',location:listing.location});
    expect(JSON.stringify(company)).not.toMatch(/hUbSpOt|CRM - agencies/);
    const abroad = review({...listing,location:'Toronto, Canada',technologies:[],employees:undefined});
    expect(abroad.fit).toBe('mismatch');
    expect(abroad.evidence.find(e=>e.field==='location')?.value).toContain('Canada');
    expect(review({...listing,location:'Toronto'}).fit).toBe('unknown');
  });

  it('tests complete staff ranges and keeps contradictory evidence on both sides',()=>{
    const size = (text:string)=>review({...listing,employees:undefined,text});
    for (const [statement,fit] of [
      ['We have 11–50 employees.','match'],['Our team has 5 to 25 employees.','unknown'],
      ['We have over 50 employees.','mismatch'],['We have 20+ employees.','unknown'],
      ['We train 18 employees every month.','unknown'],
    ]) {
      const company = size(statement);
      expect(company.fit,statement).toBe(fit);
      expect(company.employees).toBeUndefined();
    }
    const conflict = review(listing,{title,url:url+'team',text:'We have 72 employees.'});
    expect(conflict.fit).toBe('unknown');
    expect(conflict.employees).toBeUndefined();
    expect(conflict.evidence.filter(e=>e.field==='employees').map(e=>e.url)).toEqual([url,url+'team']);
  });

  it('does not infer technology, industry or location from an article, a customer or a search term',()=>{
    const text='How to choose a HubSpot CRM agency. Serving US customers. Contact us.';
    const company = review({title,url,text,published:now});
    expect(company.fit).toBe('unknown');
    expect(company.technology).toBeUndefined();
    expect(company.industry).toBeUndefined();
    expect(company.location).toBeUndefined();
    expect(company.evidence.map(e=>e.field)).toEqual(['identity']);
  });

  it('keeps the implementation statement alongside a technology listing without duplicating search hits',()=>{
    const text = 'We implement HubSpot.';
    const item = {...listing,text};
    const result = review(item,item);
    expect(result.evidence.filter(e=>e.field==='technology').map(e=>e.value)).toEqual(['Technology · HubSpot',text]);
    expect(result.reasons.join(' ')).toMatch(/implementation/);
    const service = {url:url+'services',title:'Our agency implements HubSpot.'};
    const links = review(item,service).evidence.filter(e=>e.field==='technology').map(e=>e.url);
    expect(links).toEqual([url,service.url]);
  });

  it('only quotes recent relevant announcements and does not duplicate a hit',()=>{
    const stale = now-90*day;
    const signal = {...job,published:stale};
    const company = review(listing,signal,signal,{...signal,url:job.url+'?utm_source=search'},
      {...job,title:'We are hiring a chef'}, {...job,title:'We are not hiring HubSpot developers'},
      ...[undefined,NaN,now+1,stale-1].map(published=>({...job,title:'New project with HubSpot',published})));
    expect(company.evidence.filter(e=>e.field==='signal').map(e=>e.published)).toEqual([stale]);
  });

  it('keeps the date of an activity in the description without inventing a publication date',()=>{
    const text='On 2026-12-12 we launched a HubSpot project.';
    const signal = review({...listing,text}).evidence.find(e=>e.field==='signal');
    expect(signal).toEqual({field:'signal',value:text,url,observed:now});
    for (const date of ['2026-09-01','2026-11-31','2027-01-01','2026']) {
      const company = review({...listing,text:text.replace('2026-12-12',date),published:now});
      expect(company.evidence.some(e=>e.field==='signal'),date).toBe(false);
    }
  });

  it('drops unusable links, never follows them and omits contact details and arbitrary provider properties',()=>{
    for (const address of ['http://cedarpine.example','https://x:y@cedarpine.example','https://localhost','https://127.0.0.1',
      url+'?token=sample','javascript:alert(1)'])
      expect(assess({domain,sources:[{...listing,url:address}]},filters,now)).toBeUndefined();
    const person = 'hello@cedarpine.example';
    const item = {...listing,email:person,text:'We are hiring HubSpot staff. Email '+person+'.'};
    expect(JSON.stringify(review(item))).not.toContain(person);
  });
});
