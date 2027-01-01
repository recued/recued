import { expect, it, vi } from 'vitest';
import type { ExecuteResponse } from '../../types.js';
import { preview, search } from '../growth-company-search.js';

const now=()=>Date.UTC(2026,11,30);
const filters={industry:'CRM agency',location:'United States',technology:'HubSpot',minEmployees:10,maxEmployees:50};
const record={name:'Oak Studio',primary_domain:'oakstudio.example',website_url:'http://www.oakstudio.example',
  industry:'CRM agency',country:'United States',current_technologies:[{name:'HubSpot'}],estimated_num_employees:35};
const response=(result:unknown):ExecuteResponse=>({
  recipe_id:'find-audience-companies',recipe_hash:'fixture',success:true,steps:[],errors:[],duration_ms:1,
  output:{render:[{type:'json',data:{result}}],sidebar:[]},
});
const fixture=(organizations:unknown[])=>vi.fn(async()=>response({organizations,accounts:[record]}));

it('previews only the explicit lookup and refuses bad filters before any paid work',async()=>{
  const execute=fixture([]);
  const p=preview({...filters,technology:'Google Analytics',excludeDomain:'WWW.OAKSTUDIO.example.'},{execute});
  expect(p.filters.excludeDomain).toBe('oakstudio.example');
  expect(p.queries.join(' ')).toContain('google_analytics');
  expect(p.queries.join(' ')).not.toContain('oakstudio');
  expect(p.warnings.join(' ')).toMatch(/charges per page/);
  expect(preview(filters,{}).unavailable).toMatch(/connect/i);
  const unavailable=()=> 'Connect Apollo first.';
  await expect(search(filters,{execute,unavailable},()=>{})).rejects.toThrow(unavailable());
  for (const input of [{},{excludeDomain:'seed.example'},{...filters,role:'owner'},
    {...filters,minEmployees:51},{maxEmployees:0},{minEmployees:2.5},{technology:'unsupported/id'},
    {industry:'{{vault.private}}'},{location:'\nUS\nCanada'},{...filters,excludeDomain:'a@b.example'}]) {
    await expect(search(input,{execute},()=>{})).rejects.toThrow();
  }
  expect(execute).not.toHaveBeenCalled();
});

it('distinguishes supported, missing and conflicting evidence and strips account data',async()=>{
  const execute=fixture([
    {...record,contacts:[{email:'person@oakstudio.example'}],notes:'private CRM note',show_intent:true},
    {...record,name:'Small Bend',primary_domain:'smallbend.example',website_url:'https://smallbend.example/team?token=private',
      estimated_num_employees:undefined},
    {name:'Another Firm',website_url:'https://different.example'},
    {name:'Thin',primary_domain:'thin.example'},
  ]);
  const result=await search(filters,{execute,now},()=>{});
  expect(result.provider).toMatch(/Apollo/);
  expect(result.companies.map(c=>[c.domain,c.fit])).toEqual([
    ['oakstudio.example','match'],['smallbend.example','unknown'],['different.example','mismatch'],['thin.example','unknown'],
  ]);
  const [match,partial]=result.companies;
  expect(match!.employees).toBe(35);
  expect(partial!.employees).toBeUndefined();
  expect(match!.evidence).toContainEqual(expect.objectContaining({field:'technology',observed:now(),url:'https://www.oakstudio.example/'}));
  expect(result.companies[3]!.technology).toBeUndefined();
  expect(JSON.stringify(result)).not.toMatch(/private CRM note|person@|show_intent|token=private/);
});

it('excludes the seed and its subdomains on both addresses and folds repeated sites',async()=>{
  const execute=fixture([record,{...record,website_url:'https://oakstudio.example/elsewhere'},
    {...record,primary_domain:'old.example',website_url:'https://sales.seed.example'},
    {...record,primary_domain:'seed.example',website_url:'https://renamed.example'},
    {name:'Not Seed',website_url:'https://notseed.example'},
    {name:'Local',website_url:'https://127.0.0.1'},{name:'Credentials',website_url:'https://user@bad.example'},
    {name:'Wrong',primary_domain:'localhost',website_url:'https://wrong.example'},null]);
  const result=await search({...filters,excludeDomain:'seed.example'},{execute},()=>{});
  expect(result.companies.map(c=>c.domain)).toEqual(['oakstudio.example','notseed.example']);
  expect(result.warnings.join(' ')).toMatch(/Repeated domains omitted · 1/);
  expect(result.warnings.join(' ')).toMatch(/example domain omitted · 2/);
});

it('rechecks consent on both sides of the call and never publishes an answer after revocation',async()=>{
  let active=false;
  const guard=()=>{if(!active) throw Error('Owner unavailable');};
  const execute=vi.fn(async()=>{active=false; return response({organizations:[record]});});
  await expect(search(filters,{execute},guard)).rejects.toThrow('Owner unavailable');
  expect(execute).not.toHaveBeenCalled();
  active=true;
  await expect(search(filters,{execute},guard)).rejects.toThrow('Owner unavailable');
  expect(execute).toHaveBeenCalledTimes(1);
});

it('keeps an empty answer distinct from a missing list, pending approval or an account error',async()=>{
  const run=(r:ExecuteResponse)=>search(filters,{execute:async()=>r},()=>{});
  expect((await run(response({organizations:[],accounts:[record]}))).companies).toEqual([]);
  await expect(run(response({accounts:[record]}))).rejects.toThrow(/company list/);
  await expect(run({...response({}),success:false,errors:[{status:403,message:'private account'}]})).rejects.toThrow(/connect/);
  await expect(run({...response({}),success:false,errors:[{status:422}]})).rejects.toThrow(/filters/);
  await expect(run({...response({}),success:false,awaiting_approval:true})).rejects.toThrow(/Approvals/);
  const execute=vi.fn(async()=>{throw Error('private key or query');});
  await expect(search(filters,{execute},()=>{})).rejects.toThrow(/^Apollo could not complete/);
  expect(execute).toHaveBeenCalledTimes(1);
});
