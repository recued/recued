import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import type { AutomationStatus, GrowthCommand, GrowthProfile } from '@recued/contracts';
import { createGrowth } from '../../../backend/server/src/ai-automation/growth.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

for (const width of [390,1280]) test('the owner confirms access to one campaign at '+width+'px',async({page})=>{
  const db=new Database(':memory:');
  try {
    const key=randomBytes(32);
    let installed:number|undefined=5;
    const id='evening-team-1234567890123456789012345678901234567890';
    const contracts=[{id:'other',name:'Bakery team'},{id,name:'Bakery team'}];
    const growth=createGrowth({db,workspace:'sharing',key:()=>key,installed:()=>installed,available:()=>true,
      reads:()=>true,activate:()=>false,ai:()=>false,supportsDesk:()=>!!installed,
      deskContracts:()=>contracts,
      fetch:async()=>{throw Error('Unexpected public read');},generate:async()=>{throw Error('Unexpected model call');}});
    const profile:GrowthProfile={business:'Bakery',website:'https://bakery.example',audience:'Small shops',voice:'Plain English',
      topics:['baking'],competitors:[],sources:[],channels:['article'],review:{goal:'conversations',capacity:2},
      evidence:[{fact:'Our opening hours.',url:'https://bakery.example/about'}],
      model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'UTC',responses:false,plan:false,performance:false};
    await growth.command({action:'save',revision:0,profile});
    const summer=await growth.command({action:'save',campaign:'new',revision:0,profile:{...profile,campaignName:'Summer'}});
    const campaign=summer.campaign!;
    const grants=async()=> (await growth.command({action:'get',campaign})).sharing?.grants??[];
    await page.context().exposeFunction('__sharingCommand',(args:GrowthCommand)=>growth.command(args));
    await page.context().addInitScript(()=>{
      const status:AutomationStatus={version:3,zone:'UTC',now:Date.now(),starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',business:'2 campaigns',ready:0}};
      const call=(window as unknown as {__sharingCommand:(args:GrowthCommand)=>Promise<unknown>}).__sharingCommand;
      Object.assign(window,{__connectionsFixture:async(method:string,args:GrowthCommand)=>{
        if (method==='ai_automation.request.status') return {result:status};
        if (method==='ai_automation.request.growth') return {result:await call(args)};
        if (method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      }});
    });
    await page.setViewportSize({width,height:820});
    await page.goto(HARNESS_URL+'?automation=rules&contracts=paged#automation');
    await page.getByRole('button',{name:/audience growth/i}).first().click();
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const action=(name:string)=>dialog.getByRole('button',{name,exact:true});
    const picker=dialog.getByRole('combobox',{name:'Campaign',exact:true});
    const contract=dialog.getByLabel('Active contract');
    const open=dialog.getByText('Share this review with Marketing Desk');
    const fit=async()=>expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await picker.selectOption(campaign);
    await expect(picker).toHaveValue(campaign);
    await open.click();
    await action('Review read access').click();
    await expect(contract).toBeFocused();
    await contract.selectOption(id);
    await fit();
    await action('Review read access').press('Enter');
    await expect(dialog.getByRole('heading',{name:/Confirm ongoing access.*Summer/})).toBeFocused();
    await expect(dialog.getByText(id,{exact:true})).toBeVisible();
    await fit();
    expect(await grants()).toEqual([]);
    await action('Allow read access only').click();
    const group=dialog.getByRole('group',{name:'Contract '+id});
    await expect(group).toContainText('Read only');
    expect(await grants()).toEqual([{contract_id:id,access:'read'}]);
    await fit();
    if (width===390) {
      await action('Allow decisions').click();
      await action('Cancel').click();
      await expect(group).toContainText('Read only');
      installed=undefined;
      await picker.selectOption('default');
      await expect(picker).toHaveValue('default');
      await expect(dialog.getByText(/The pack is unavailable/)).toBeVisible();
      await picker.selectOption(campaign);
      await expect(group).toContainText(id);
      await expect(action('Allow decisions')).toHaveCount(0);
      await action('Remove access').click();
      await action('Remove access').click();
      await expect(group).toHaveCount(0);
      expect(await grants()).toEqual([]);
    } else {
      await action('Allow decisions').click();
      await action('Allow reading and decisions').click();
      await expect(group).toContainText('Read and decide');
      await action('Setup').click();
      await expect(dialog.getByText(/Saving Setup removes/)).toBeVisible();
      page.once('dialog',prompt=>prompt.dismiss());
      await action('Save for manual use').click();
      await expect(action('Try a rehearsal')).toBeVisible();
      expect(await grants()).toEqual([{contract_id:id,access:'decide'}]);
      await action('Try a rehearsal').click();
      await expect(action('Back to setup')).toBeVisible();
      contracts.length=0;
      page.once('dialog',prompt=>prompt.accept());
      await action('Save for manual use').click();
      await expect(open).toBeVisible();
      expect(await grants()).toEqual([]);
      await open.click();
      await dialog.getByRole('link',{name:'Contracts → Others'}).click();
      await expect(dialog).toHaveCount(0);
      await page.getByRole('button',{name:'+ New contract'}).click();
      await expect(page.getByRole('button',{name:'MCP tools',exact:true})).toBeVisible();
    }
  } finally { db.close(); }
});
