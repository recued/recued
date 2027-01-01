import { expect, it } from 'vitest';
import type { GrowthSharing, GrowthView } from '@recued/contracts';
import { check, confirmation, propose, render, resetNotice } from '../growth-sharing.js';

const one={id:'desk/1',name:'Bread <b>club</b>'}, two={id:'desk/2',name:one.name};
const sharing:GrowthSharing={enabled:true,contracts:[one,two],grants:[{contract_id:one.id,access:'read'}]};
const v:GrowthView={
  state:'manual',ready:0,revision:6,campaign:'summer',sharing,
  campaigns:['Main','Summer & fall'].map((name,i)=>({name,id:i?'summer':'default',state:'manual',ready:0,attention:false})),
  cases:[],history:[],next_checks:{},usage:{day:'2026-12-29',calls:0,tokens:0},can_read:true,can_schedule:false,running:false,
};

it('shows saved access separately and confirms the exact campaign, contract and rights before a grant',()=>{
  const html=render(v);
  expect(html).toContain('Bread &lt;b&gt;club&lt;/b&gt;');
  expect(html).toContain('Allow decisions');
  expect(html).not.toContain('<option value="desk/1"');
  expect(html).toContain('<option value="desk/2"');
  const read=propose(v,'read',two.id);
  expect(read).toEqual({action:'share',campaign:'summer',revision:6,contract_id:'desk/2',access:'read'});
  const prompt=confirmation(v,read);
  expect(prompt).toContain('Summer &amp; fall');
  expect(prompt).toContain('desk/2');
  expect(prompt).not.toMatch(/desk\/1|<b>|Main/);
  expect(prompt).toContain('future finds');
  expect(prompt).toContain('cannot see your private notes');
  expect(prompt).toContain('until you remove it or save Setup again');
  expect(prompt).toContain('separate grant');
  expect(prompt).toContain('cannot keep or reject');
  const more=confirmation(v,propose(v,'decide',one.id));
  expect(more).toContain('whole visible group');
  expect(more).toContain('weekly capacity');
  expect(more).toContain('reject one find with a reason');
});

it('rechecks the selected identity independently of the campaign revision and list order',()=>{
  const choice=propose(v,'decide',two.id);
  const fresh=(contracts:GrowthSharing['contracts'])=>({...v,sharing:{...sharing,contracts}});
  expect(()=>check(v,choice,fresh([two,one]))).not.toThrow();
  for (const changed of [fresh([one]),fresh([{...two,name:'Replacement'}]),{...v,campaign:'default'},
    {...v,revision:7},{...v,sharing:undefined},{...v,sharing:{...sharing,enabled:false}}]) {
    expect(()=>check(v,choice,changed)).toThrow(/Reload/);
  }
});

it('keeps only removal when the campaign or server stops allowing access',()=>{
  const choice=propose(v,'decide',one.id);
  const states:Partial<GrowthView>[]=[{state:'paused'},{state:'changed'},{state:'unavailable'},{running:true},{can_read:false}];
  for (const state of states) {
    const off={...v,...state};
    expect(render(off)).toContain('Remove access');
    expect(render(off)).not.toMatch(/Allow decisions|Share this review/);
    expect(()=>check(v,choice,off)).toThrow();
    expect(()=>propose(off,'read',two.id)).toThrow();
    expect(propose(off,'remove',one.id).contract_id).toBe(one.id);
  }
});

it('still offers contract setup when the only saved contract is gone',()=>{
  const html=render({...v,sharing:{...sharing,contracts:[]}});
  expect(html).toContain('Remove access');
  expect(html).toContain('MCP tools');
  expect(html).not.toContain('<select');
});

it('leaves removal available for a missing contract or pack and older servers unchanged',()=>{
  const older={...v,sharing:undefined};
  expect(render(older)+resetNotice(older)).toBe('');
  expect(()=>propose(older,'read',one.id)).toThrow();
  for (const s of [{...sharing,contracts:[two]},{...sharing,enabled:false}]) {
    const saved={...v,sharing:s};
    const html=render(saved);
    expect(html).toContain(one.id);
    expect(html).toContain('Remove access');
    expect(html).not.toContain('Allow decisions');
    expect(()=>propose(saved,'decide',one.id)).toThrow();
    expect(()=>propose(saved,'remove',two.id)).toThrow();
    expect(propose(saved,'remove',one.id)).toMatchObject({access:'remove',contract_id:one.id});
    if (!s.enabled) expect(html).not.toContain('<select');
    expect(resetNotice(saved)).toContain('Saving Setup removes');
  }
  expect(resetNotice({...v,sharing:{...sharing,grants:[]}})).toBe('');
});

it('uses the company consent rows independently of public finds, including after losing the pack',()=>{
  const companySharing={...sharing,grants:[]};
  const view={...v,companySharing};
  const prompt=propose(view,'decide',one.id,true);
  expect(prompt).toMatchObject({scope:'companies',contract_id:one.id});
  expect(confirmation(view,prompt)).toContain('undecided company');
  expect(confirmation(view,prompt)).not.toContain('whole visible group');
  expect(()=>check(view,prompt,{...view,companySharing:undefined})).toThrow();
  expect(()=>propose(v,'read',one.id,true)).toThrow();
  const closed={...v,sharing:undefined,companySharing:{...sharing,enabled:false}};
  expect(render(closed,true)).toContain('Remove access');
  expect(resetNotice(closed)).toContain('access');
  expect(propose(closed,'remove',one.id,true)).toMatchObject({scope:'companies',access:'remove'});
});
