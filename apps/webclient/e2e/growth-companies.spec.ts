import {randomBytes} from 'node:crypto';
import {expect,test} from '@playwright/test';
import Database from 'better-sqlite3';
import type {AutomationStatus,GrowthCommand,GrowthProfile} from '@recued/contracts';
import {createGrowth} from '../../../backend/server/src/ai-automation/growth.js';
import {HARNESS_URL,installFullAppHooks} from './helpers/full-app.js';

installFullAppHooks();

const profile:GrowthProfile={
  campaignName:'CRM partners',business:'Change Desk',website:'https://changes.example.org',audience:'CRM agencies',
  voice:'Plain English',topics:['approval workflows'],competitors:[],sources:[],channels:['article'],
  review:{goal:'conversations',capacity:2},evidence:[{fact:'Changes can require approval.',url:'https://changes.example.org/help'}],
  model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'UTC',responses:false,plan:false,performance:false,
};

// Only the recipe executor is a stand-in. The owner service, provider parsing,
// qualification, duplicate handling and campaign persistence run normally.
function agency(name:string,domain:string,count?:number) {
  return {
    name,website_url:'https://'+domain,primary_domain:domain,industry:'CRM agency',country:'United States',
    current_technologies:[{name:'HubSpot',uid:'hubspot'}],estimated_num_employees:count,
    short_description:name+' is a CRM agency based in the United States. We implement HubSpot.'+
      (count?' Our team has '+count+' employees.':''),
  };
}
const seed=agency('Blue Orchard','blueorchard.example',24);
const other=agency('River Vale','rivervale.example',36);
other.short_description+=' We launched a HubSpot permissions project on 2026-12-17.';

for (const width of [390,1280]) test('review a company and edit the search for similar companies at '+width+'px',async({page})=>{
  const db=new Database(':memory:');
  try {
    const key=randomBytes(32);
    const requests:string[]=[];
    const feeds:string[]=[];
    const growth=createGrowth({db,workspace:'companies',key:()=>key,installed:()=>1,available:()=>true,
      reads:()=>true,activate:()=>false,ai:()=>false,
      fetch:async(kind,address)=>{
        if(kind!=='feed') throw Error('Unexpected public read');
        feeds.push(address);
        return [{title:'We are hiring HubSpot developers',excerpt:'We implement HubSpot.',
          url:'https://blueorchard.example/jobs',published:Date.now()-86400000}];
      },generate:async()=>{throw Error('Unexpected model call');},
      supportsCompanies:()=>true,supportsDesk:()=>true,deskContracts:()=>[{id:'company-reader',name:'Research team'}],
      companySearch:{now:()=>Date.parse('2026-12-28T10:00Z'),execute:async request=>{
        requests.push(JSON.stringify(request));
        const organizations=requests.length===1 ? [seed,agency('Pine Works','pineworks.example'),agency('Fern Labs','unrelated.example',16)]
          : [seed,agency('Blue Orchard','blog.blueorchard.example',24),other,{...other,website_url:'https://www.rivervale.example'}];
        return {recipe_id:'find-audience-companies',recipe_hash:'fixture',success:true,steps:[],errors:[],duration_ms:1,
          output:{render:[{type:'json',data:{result:{organizations}}}],sidebar:[]}};
      }},
    });
    const saved=await growth.command({action:'save',revision:0,profile});
    await page.context().exposeFunction('__companyCommand',(args:GrowthCommand)=>growth.command(args));
    await page.context().addInitScript(()=>{
      const status:AutomationStatus={version:3,zone:'UTC',now:Date.now(),starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',ready:0,business:'Change Desk'}};
      const call=(window as unknown as {__companyCommand:(args:GrowthCommand)=>Promise<unknown>}).__companyCommand;
      Object.assign(window,{__connectionsFixture:async(method:string,args:GrowthCommand)=>{
        if (method==='ai_automation.request.status') return {result:status};
        if (method==='ai_automation.request.growth') return {result:await call(args)};
        if (method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      }});
    });
    await page.setViewportSize({width,height:820});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    await page.getByRole('button',{name:'Review audience growth'}).first().click();
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
    const fit=async()=>expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await click('Companies');
    await dialog.getByLabel('Industry').fill('CRM agency');
    await dialog.getByLabel('Location').fill('United States');
    await dialog.getByLabel('Technology').fill('HubSpot');
    await dialog.getByLabel('Minimum employees').fill('10');
    await dialog.getByLabel('Maximum employees').fill('50');
    await fit();
    await click('Preview search');
    await expect(dialog.getByText(/Search terms for Apollo/)).toBeVisible();
    await expect(dialog.getByText(/Employees · 10,50/)).toBeVisible();
    await fit();
    expect(requests).toHaveLength(0);
    await click('Run search');
    const result=(name:string)=>dialog.getByRole('region',{name,exact:true});
    const example=result('Blue Orchard');
    await expect(example).toContainText('Matches the criteria');
    await expect(result('Pine Works')).toContainText('Missing evidence');
    await expect(result('Fern Labs')).toContainText('Doesn’t match');
    await example.getByText(/Check the evidence/).click();
    await expect(example.getByRole('link',{name:'Website listed by Apollo · blueorchard.example'}).first())
      .toHaveAttribute('href','https://blueorchard.example/');
    await fit();

    await example.getByText('Check a company feed',{exact:true}).click();
    await example.getByLabel('Public feed address').fill('https://blueorchard.example/feed');
    expect(feeds).toEqual([]);
    await example.getByRole('button',{name:'Read this feed'}).click();
    await expect(example.getByText(/Company feed checked/)).toBeVisible();
    expect(feeds).toEqual(['https://blueorchard.example/feed']);
    await example.getByText(/Public activity/).click();
    await expect(example.getByText('We are hiring HubSpot developers')).toBeVisible();
    await expect(example.getByRole('link',{name:'Feed entry · blueorchard.example'}))
      .toHaveAttribute('href','https://blueorchard.example/jobs');
    await fit();
    await example.getByText('Find similar',{exact:true}).click();
    await expect(example.getByLabel('Industry')).toHaveValue('CRM agency');
    await expect(example.getByLabel('Minimum employees')).toHaveValue('10');
    await example.getByLabel('Minimum employees').fill('30');
    await fit();
    await example.getByRole('button',{name:'Preview search'}).press('Enter');
    await expect(dialog.getByText(/Employees · 30,50/)).toBeVisible();
    await expect(dialog.getByText('blueorchard.example',{exact:true}).filter({visible:true})).toBeVisible();
    expect(requests).toHaveLength(1);
    await click('Run search');
    const river=result('River Vale');
    await expect(river).toContainText('Matches the criteria');
    await river.getByText(/Public activity/).click();
    await expect(river.getByText(/HubSpot permissions project/)).toBeVisible();
    await expect(river.getByRole('link',{name:'Website listed by Apollo · rivervale.example'})).toBeVisible();
    await expect(dialog.getByText(/Buying intent is unknown/)).toBeVisible();
    await expect(example).toHaveCount(0);
    await expect(dialog.getByRole('heading',{name:'River Vale'})).toHaveCount(1);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain('30,50');
    expect(requests[1]).not.toMatch(/blueorchard|Blue Orchard|Change Desk|changes\.example|approval workflows/);
    await fit();
    expect((await growth.command({action:'get'})).companies?.saved).toBeUndefined();
    await click('Save results');
    await expect(dialog.getByRole('heading',{name:'Saved companies'})).toBeVisible();
    await fit();
    if (width===1280) {
      await result('River Vale').getByRole('button',{name:'Keep',exact:true}).click();
      await expect(result('River Vale')).toContainText('Kept');
      expect((await growth.command({action:'get'})).companies?.saved?.companies[0]?.decision).toBe('keep');
    }
    await dialog.getByText('Share the saved company sample with Marketing Desk').click();
    await dialog.getByLabel('Active contract').selectOption('company-reader');
    await click('Review read access');
    await expect(dialog.getByRole('heading',{name:/Confirm company access/})).toBeVisible();
    await fit();
    await click('Allow read access only');
    await expect(dialog.getByText('Read only',{exact:true})).toBeVisible();
    expect(growth.companyRead('company-reader','list')).toMatchObject({campaigns:[{access:'read'}]});
    expect(growth.deskReview('company-reader','list')).toEqual({campaigns:[]});
    await click('Remove access');
    await click('Remove access');
    await expect(dialog.getByText('Read only',{exact:true})).toHaveCount(0);
    expect(growth.companyRead('company-reader','list')).toEqual({campaigns:[]});
    const current=await growth.command({action:'get'});
    expect(current.profile).toEqual(saved.profile);
    expect(current.next_checks).toEqual(saved.next_checks);
  } finally { db.close(); }
});
