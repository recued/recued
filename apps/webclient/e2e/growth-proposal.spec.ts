import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import type { AutomationStatus, GrowthCommand, GrowthProfile } from '@recued/contracts';
import { createGrowth } from '../../../backend/server/src/ai-automation/growth.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

for(const width of [390,1280]) test('edit a suggested audience before changing a shared campaign at '+width+'px',async({page})=>{
  const db=new Database(':memory:');
  try {
    const key=randomBytes(32);
    const id='campaign-desk';
    let reads=true;
    const growth=createGrowth({db,workspace:'proposal',key:()=>key,installed:()=>6,available:()=>true,
      reads:()=>reads,activate:()=>false,ai:()=>false,supportsDesk:()=>true,
      deskContracts:()=>[{id,name:'Campaign desk'}],
      fetch:async()=>{throw Error('Unexpected read');},generate:async()=>{throw Error('Unexpected AI call');}});
    const profile:GrowthProfile={business:'CRM supplier',website:'https://supplier.example/',audience:'Agency owners',
      topics:['sales'],competitors:['Existing'],sources:[],channels:['article'],voice:'Keep it short',
      criteria:{keywords:[{mode:'require',text:'client approval'}]},review:{goal:'conversations',capacity:2},
      evidence:[{fact:'We support two reviewers.',url:'https://supplier.example/about'}],
      model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'UTC',responses:false,plan:false,performance:false};
    const saved=await growth.command({action:'save',revision:0,profile});
    await growth.command({action:'share',contract_id:id,access:'read',revision:saved.revision});
    reads=width===1280;
    const read=()=>growth.command({action:'get'});
    const initial=await read();
    const calls:GrowthCommand[]=[];
    await page.context().exposeFunction('__campaignCommand',async(args:GrowthCommand)=>{
      calls.push(args);
      if(args.action==='propose' && args.change.kind==='website') {
        // The browser sees a page fixture. Never contact the site's address.
        const v=await growth.command({...args,change:{kind:'description',description:'We help clinics manage calendars.'}});
        return {...v,proposal:{...v.proposal,website:profile.website,evidence:['<img src=x onerror="fail()">']}};
      }
      return growth.command(args);
    });
    await page.context().addInitScript(()=>{
      const status:AutomationStatus={version:3,zone:'UTC',now:Date.now(),starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',business:'CRM supplier',ready:0}};
      const call=(window as unknown as {__campaignCommand:(args:GrowthCommand)=>Promise<unknown>}).__campaignCommand;
      Object.assign(window,{__connectionsFixture:async(method:string,args:GrowthCommand)=>{
        if(method==='ai_automation.request.status') return {result:status};
        if(method==='ai_automation.request.growth') return {result:await call(args)};
        if(method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      }});
    });
    await page.setViewportSize({width,height:820});
    await page.goto(HARNESS_URL+'?automation=rules&contracts=paged#automation');
    await page.getByRole('button',{name:/audience growth/i}).first().click();
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const action=(name:string)=>dialog.getByRole('button',{name,exact:true});
    const audience=dialog.getByLabel('Audience',{exact:true});
    await action('Setup').click();
    await dialog.getByLabel('AI language and tone').fill('Short and precise');
    await dialog.getByText('Suggest two audiences',{exact:true}).click();
    const description=dialog.getByLabel(/What do you offer/);
    await description.fill('We help agencies manage approvals for CRM updates.');
    if(width===1280) {
      await expect(dialog.getByText(/request just this address/)).toContainText(profile.website);
      await action('Read this public page').click();
      await expect(dialog.getByText(/<img src=x/)).toBeVisible();
      expect(calls.at(-1)).toEqual({campaign:'default',revision:initial.revision,action:'propose',
        change:{kind:'website',website:profile.website}});
      await dialog.getByLabel('Website',{exact:true}).fill(profile.website+'?private=yes');
      await expect(action('Read this public page')).toBeDisabled();
      await expect(action('Apply audience 1')).toHaveCount(0);
      await dialog.getByLabel('Website',{exact:true}).fill(profile.website);
    } else {
      await expect(action('Read this public page')).toHaveCount(0);
      await expect(dialog.getByText(/website reads are off/)).toBeVisible();
    }
    await action('Use description').click();
    await expect(dialog.getByText(/buying intent/)).toBeVisible();
    const first=dialog.getByLabel('Who to reach').first();
    await expect(first).toHaveValue(/agencies/);
    await expect(dialog.getByLabel('Who to reach').last()).toHaveValue(/administrator/i);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await first.fill('US HubSpot implementers with 10–50 staff');
    await dialog.getByLabel('Problem · first search').first().fill('HubSpot approvals');
    await dialog.getByLabel('Other searches').first().fill('client sign-off');
    const omit=dialog.getByLabel('Add exclusions').first();
    await omit.fill('jobs, approval');
    await action('Apply audience 1').click();
    await expect(dialog.getByText(/conflicts with your keywords/)).toBeVisible();
    await expect(audience).toHaveValue('Agency owners');
    await omit.fill('jobs, exam prep');
    await action('Apply audience 1').click();
    await expect(audience).toBeFocused();
    await expect(audience).toHaveValue('US HubSpot implementers with 10–50 staff');
    await expect(dialog.getByLabel('Topics · up to 3')).toHaveValue('HubSpot approvals, client sign-off');
    expect(await read()).toMatchObject({revision:initial.revision,profile:initial.profile,sharing:initial.sharing});
    expect(initial.sharing?.grants).toHaveLength(1);
    page.once('dialog',d=>d.dismiss());
    await action('Save for manual use').click();
    await expect(audience).toBeVisible();
    expect((await read()).revision).toBe(initial.revision);
    page.once('dialog',d=>d.accept());
    await action('Save for manual use').click();
    await expect(audience).toHaveCount(0);
    const current=await read();
    expect(current.profile).toMatchObject({...profile,audience:'US HubSpot implementers with 10–50 staff',
      voice:'Short and precise',topics:['HubSpot approvals','client sign-off'],criteria:{keywords:[
        {text:'client approval',mode:'require'},{text:'jobs',mode:'exclude'},{text:'exam prep',mode:'exclude'}]}});
    expect(current.sharing?.grants).toEqual([]);
    expect(JSON.stringify(current)).not.toContain('We help agencies');
  } finally { db.close(); }
});
