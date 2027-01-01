import {describe,expect,it} from 'vitest';
import type {GrowthCompany,GrowthCompaniesView,GrowthCompanyFilters,GrowthCompanyPreview,GrowthCompanySearch,GrowthView} from '@recued/contracts';
import {read,render,similar} from '../growth-companies.js';

const at=Date.parse('2026-12-28T10:00Z');
const terms={industry:'CRM agency',location:'United States',technology:'HubSpot'};
const filters:GrowthCompanyFilters={...terms,minEmployees:10,maxEmployees:50};
const seed:GrowthCompany={
  id:'orchard',name:'Blue Orchard',domain:'blueorchard.example',fit:'match',...terms,employees:24,
  reasons:['24 employees fit the requested range.'],
  evidence:[{field:'employees',value:'Our 24 employees',url:'https://blueorchard.example/about',observed:at}],
};
const sample:GrowthCompanySearch={at,companies:[seed],filters,provider:'Example search',warnings:[]};
const preview:GrowthCompanyPreview={filters,provider:sample.provider,queries:['CRM agency · United States · HubSpot'],warnings:[]};
const view=(companies?:GrowthCompaniesView)=>({companies} as GrowthView);
const token='private-token';

// Each result has an independent editor. The browser exercises the actual form fields.
function forms(...rows:[string,Record<string,string|undefined>][]) {
  return {querySelectorAll:()=>rows.map(([companyForm,values])=>({
    dataset:{companyForm},querySelector:(selector:string)=>({value:values[selector.match(/company-(\w+)/)![1]!]??''}),
  }))} as unknown as HTMLElement;
}
const values={...terms,min:'10',max:'50'};

describe('Company research in the owner review',()=>{
  it('starts with facts from the example, reusing a supported size range without filling in unknowns',()=>{
    expect(similar(seed,filters)).toEqual({...filters,excludeDomain:seed.domain});
    expect(similar({...seed,fit:'unknown',employees:undefined,technology:undefined},filters))
      .toEqual({industry:terms.industry,location:terms.location,excludeDomain:seed.domain});
    expect(similar({...seed,fit:'mismatch'},filters)).toBeUndefined();
    expect(similar({...seed,fit:'unknown',industry:undefined,employees:undefined,location:undefined,technology:undefined},filters))
      .toBeUndefined();
  });

  it('uses edits from the selected row and binds the exclusion to its domain for both temporary and saved results',()=>{
    const inputs=forms(['',values],[seed.id,{...values,industry:' Consulting ',location:'',max:'70',domain:'different.example'}]);
    for (const v of [view({sample,token}),view({saved:sample})]) {
      expect(read(inputs,v,'preview',seed.id)).toEqual({kind:'preview',filters:{
        industry:'Consulting',technology:'HubSpot',minEmployees:10,maxEmployees:70,excludeDomain:seed.domain,
      }});
      expect(()=>read(inputs,v,'preview','gone')).toThrow();
      expect(read(inputs,v,'preview')).toEqual({kind:'preview',filters});
    }
  });

  it('allows only the current preview to authorize a lookup, including after a similar search is edited',()=>{
    const edited=view({preview:{...preview,filters:{...filters,excludeDomain:seed.domain}},token});
    const current=forms(['',values]);
    expect(render(edited)).toContain(preview.queries[0]!);
    expect(render(edited)).not.toContain(token);
    expect(read(current,edited,'search')).toEqual({kind:'search',token});
    const changed=forms(['',{...values,min:'20'}]);
    expect(()=>read(changed,edited,'search')).toThrow(/changed/);
    expect(read(changed,edited,'preview')).toEqual({kind:'preview',filters:{...filters,minEmployees:20,excludeDomain:seed.domain}});
    for (const v of [view({preview}),view({preview:{...preview,unavailable:'Connect a search provider.'},token}),view({sample,token})]) {
      expect(render(v)).not.toContain('Run search');
      expect(()=>read(current,v,'search')).toThrow();
    }
    expect(render(view({preview:{...preview,unavailable:'Connect a search provider.'}}))).toContain('Connect a search provider.');
  });

  it('rejects empty searches and impossible or non-integer employee bounds without treating them as blank',()=>{
    for (const input of [{},{min:'0'},{min:'50',max:'10'},{max:'1.5'},{min:'1e4'},{min:'100000001'}])
      expect(()=>read(forms(['',input]),view({}),'preview')).toThrow();
  });

  it('keeps owner actions on the saved list and offers a separate save for a temporary replacement',()=>{
    const current=view({sample,saved:sample,token});
    expect(render(current)).toContain('Replace saved results');
    expect(read(forms(),current,'save')).toEqual({kind:'save',token});
    for (const kind of ['keep','dismiss','reset','clear']) expect(()=>read(forms(),current,kind,seed.id)).toThrow();
    const saved=view({saved:sample});
    expect(read(forms(),saved,'keep',seed.id)).toEqual({kind:'keep',id:seed.id});
    expect(()=>read(forms(),saved,'dismiss','gone')).toThrow();
    expect(()=>read(forms(),saved,'save')).toThrow();
    expect(render(view())).toBe('');
  });

  it('separates evidence from public activity, escapes untrusted text and links only to public HTTPS sources',()=>{
    const item:GrowthCompany={...seed,name:'<img src=x>',reasons:['<strong>Check</strong>'],
      evidence:[...seed.evidence,{field:'signal',value:'Hiring <script>',url:'https://blueorchard.example/jobs',observed:at,published:at-86400000},
        ...['javascript:alert(1)','https://127.0.0.1','https://me:secret@example.org'].map(url=>({...seed.evidence[0]!,url}))]};
    const html=render(view({sample:{...sample,companies:[item]},token}));
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).toContain('&lt;strong&gt;Check&lt;/strong&gt;');
    expect(html).toContain('Hiring &lt;script&gt;');
    expect(html).toContain('Buying intent is unknown');
    expect(html).toContain('Published');
    expect(html).toContain('Checked');
    expect(html).toContain('https://blueorchard.example/jobs');
    expect(html).not.toMatch(/<img|<script>|javascript:|127\.0\.0\.1|me:secret/);
  });
});
