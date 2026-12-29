import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import type { AutomationStatus, GrowthCommand } from '@recued/contracts';
import { createGrowth } from '../../../backend/server/src/ai-automation/growth.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('continue a conversation on a phone and correct and complete it on a wide screen',async({page})=>{
  const db=new Database(':memory:');
  try {
    const now=Date.parse('2026-12-15T10:00:00Z'),key=randomBytes(32);
    const growth=createGrowth({db,workspace:'follow',key:()=>key,now:()=>now,installed:()=>4,available:()=>true,
      reads:()=>false,activate:()=>false,ai:()=>false,
      fetch:async()=>{throw Error('Unexpected public read');},generate:async()=>{throw Error('Unexpected model call');}});
    const proof={url:'https://bakery.example/guide',fact:'The guide has a table of baking times.'};
    const url='https://forum.example/baking';
    let v=await growth.command({action:'save',revision:0,profile:{
      business:'Bakery',website:'https://bakery.example',audience:'Small shops',voice:'Plain English',
      topics:['baking'],competitors:[],sources:[],channels:['reply'],evidence:[proof],
      review:{goal:'conversations',capacity:3,success:{kind:'reply',target:2}},
      model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'UTC',responses:false,plan:false,performance:false}});
    v=await growth.command({action:'capture',revision:v.revision,url,title:'Baking for a morning market',excerpt:'Loaf sizes'});
    v=await growth.command({action:'choose',revision:v.revision,decision:{kind:'keep',id:v.cases[0]!.id}});
    const work=v.daily!.work[0]!.id;
    v=await growth.command({action:'work',revision:v.revision,work,change:{kind:'destination',additional:false,
      route:{url,channel:'reply',name:'Bakers forum',policy:'human',format:'text',audience:'Bakers',rules:'Write by hand',
        step:'Check baking times',proof}}});
    for(const kind of ['action','reply'] as const) v=await growth.command({action:'outcome',revision:v.revision,
      entry:{kind,work,note:kind==='action'?'I posted a chart':'They asked about half loaves',date:'2026-12-15'}});
    await page.context().exposeFunction('__followCommand',(cmd:GrowthCommand)=>growth.command(cmd));
    await page.context().addInitScript(at=>{
      const status:AutomationStatus={version:3,zone:'UTC',now:at,starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',business:'Bakery',ready:0}};
      const call=(window as unknown as {__followCommand:(cmd:GrowthCommand)=>Promise<unknown>}).__followCommand;
      Object.assign(window,{__connectionsFixture:async(method:string,cmd:GrowthCommand)=>{
        if(method==='ai_automation.request.status') return {result:status};
        if(method==='ai_automation.request.growth') return {result:await call(cmd)};
        if(method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      }});
    },now);
    await page.setViewportSize({width:390,height:820});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    await page.getByRole('button',{name:/audience growth/i}).first().click();
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
    await dialog.getByRole('button',{name:/^Private follow-ups/}).first().click();
    await button('Add next exchange').click();
    await dialog.getByLabel('What did they ask next?').fill('Can I freeze them?');
    const next=dialog.getByLabel('What will you follow up on?');
    await next.fill('Check the recipe');
    await dialog.getByLabel('Follow up on',{exact:true}).fill('2026-12-15');
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await button('Save follow-up').click();
    await expect(dialog.getByText(/Due now/)).toBeVisible();
    await button('Review · 1').click();
    await button('Private follow-up due').click();
    await page.setViewportSize({width:1280,height:840});
    await button('Correct follow-up').press('Enter');
    await expect(next).toHaveValue('Check the recipe');
    await next.fill('Test a half loaf');
    await dialog.getByLabel('Follow up on',{exact:true}).fill('2026-12-16');
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await button('Save correction').click();
    await expect(dialog.getByText(/Test a half loaf/)).toBeVisible();
    await expect(button('Review · 0')).toBeVisible();
    await button('Complete follow-up').press('Enter');
    await expect(dialog.getByText(/Completed ·/)).toBeVisible();
    await button('History').click();
    await expect(dialog.getByText(/Relevant reply · 1 \/ 2 distinct actions/)).toBeVisible();
  } finally { db.close(); }
});
