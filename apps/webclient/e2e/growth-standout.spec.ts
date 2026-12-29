import {randomBytes} from 'node:crypto';
import {expect, test} from '@playwright/test';
import Database from 'better-sqlite3';
import type {AutomationStatus, GrowthCommand} from '@recued/contracts';
import {createGrowth} from '../../../backend/server/src/ai-automation/growth.js';
import {HARNESS_URL, installFullAppHooks} from './helpers/full-app.js';

installFullAppHooks();

for (const width of [390,1280]) test('compare, correct and remove an observed post at '+width+'px',async({page})=>{
  const db=new Database(':memory:');
  try {
    const key=randomBytes(32);
    const growth=createGrowth({db,workspace:'observations',key:()=>key,installed:()=>1,available:()=>true,
      reads:()=>false,activate:()=>false,ai:()=>false,
      fetch:async()=>{throw Error('Unexpected public read');},generate:async()=>{throw Error('Unexpected model call');}});
    await growth.command({action:'save',revision:0,profile:{
      business:'Test kitchen',website:'https://kitchen.example.org',audience:'Home bakers',voice:'Plain English',
      topics:['steam'],competitors:[],sources:[],channels:['article'],review:{goal:'conversations',capacity:1},
      evidence:[{fact:'We test ovens.',url:'https://kitchen.example.org/tests'}],
      model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'UTC',responses:false,plan:false,performance:false,
    }});
    await page.context().exposeFunction('__comparePosts',(command:GrowthCommand)=>growth.command(command));
    await page.context().addInitScript(()=>{
      const status:AutomationStatus={version:3,zone:'UTC',now:Date.now(),starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',ready:0,business:'Test kitchen'}};
      const invoke=(window as unknown as {__comparePosts:(cmd:GrowthCommand)=>Promise<unknown>}).__comparePosts;
      Object.assign(window,{__connectionsFixture:async(method:string,cmd:GrowthCommand)=>{
        if(method==='ai_automation.request.status') return {result:status};
        if(method==='ai_automation.request.growth') return {result:await invoke(cmd)};
        if(method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      }});
    });
    const unexpected:string[]=[];
    await page.route(/^https:\/\/x\.com\//,route=>{unexpected.push(route.request().url());return route.abort();});
    await page.setViewportSize({width,height:820});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    await page.getByRole('button',{name:'Review audience growth'}).first().click();
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
    await click('Compare posts');
    await dialog.getByLabel('Public post link').fill('https://x.com/loaf/status/1234567890123456789');
    await dialog.getByLabel('Count to compare').selectOption('replies');
    await dialog.getByLabel('Age in hours').fill('24');
    const count=dialog.getByLabel('Count on this post');
    await count.fill('40');
    await dialog.getByRole('textbox',{name:/Counts on .* earlier posts/}).fill('8 9 8 4 200');
    const note=dialog.getByRole('textbox',{name:/What stood out/});
    await note.fill('A question about a wasted batch');
    const confirmation=dialog.getByRole('checkbox',{name:/each earlier post once/});
    await confirmation.check();
    expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await click('Save comparison');
    await expect(dialog).toContainText('5× the median');
    await click('Edit comparison');
    await expect(note).toHaveValue('A question about a wasted batch');
    await expect(confirmation).not.toBeChecked();
    await count.fill('0');
    await confirmation.check();
    await click('Save changes');
    await expect(dialog).toContainText('8 below the median');
    await click('Edit comparison');
    page.once('dialog',prompt=>prompt.accept());
    await click('Remove comparison');
    await expect(dialog.getByRole('button',{name:'Save comparison'})).toBeVisible();
    await expect(dialog.getByRole('button',{name:'Edit comparison'})).toHaveCount(0);
    expect(unexpected).toEqual([]);
  } finally {db.close();}
});
