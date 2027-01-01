import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import type { AutomationStatus, GrowthCommand, GrowthProfile } from '@recued/contracts';
import { createGrowth } from '../../../backend/server/src/ai-automation/growth.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

for (const width of [390,1280]) test('inspect the latest search and return to a kept find at '+width+'px',async({page})=>{
  const db=new Database(':memory:');
  try {
    let reads=0;
    const key=randomBytes(32);
    const growth=createGrowth({db,workspace:'local',key:()=>key,installed:()=>4,available:()=>true,
      reads:()=>true,activate:()=>false,ai:()=>false,generate:async()=>{throw Error('Unexpected model call');},
      fetch:async source=>{
        reads++;
        if(source==='podcasts') throw Error('Unavailable');
        if(source==='hn') return {hits:Array.from({length:12},(_,i)=>({
          objectID:String(i+1),title:i===0?'Baking <script> sale':'Baking lessons '+i,points:9,num_comments:0,
          story_text:'Where can I learn?',created_at:new Date().toISOString(),
        }))};
        if(source==='dev') return Array.from({length:12},(_,i)=>({
          id:i+1,url:'https://dev.to/baker/question-'+i,title:'Baking question '+i,comments_count:4,
        }));
        throw Error('Unexpected public read');
      }});
    const profile:GrowthProfile={business:'Bakery',website:'https://bakery.example',audience:'Small shops',voice:'Plain English',
      topics:['baking'],competitors:[],sources:['hn','dev','podcasts'],channels:['article'],review:{goal:'conversations',capacity:2},
      criteria:{keywords:[{mode:'exclude',text:'sale'}]},evidence:[{fact:'Our hours',url:'https://bakery.example/about'}],
      model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'UTC',responses:false,plan:false,performance:false};
    await growth.command({action:'save',revision:0,profile});
    await page.context().exposeFunction('__growthCommand',(args:GrowthCommand)=>growth.command(args));
    await page.context().addInitScript(()=>{
      const status:AutomationStatus={version:3,zone:'UTC',now:Date.now(),starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',business:'Bakery',ready:0}};
      const call=(window as unknown as {__growthCommand:(args:GrowthCommand)=>Promise<unknown>}).__growthCommand;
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
    const filter=(name:string)=>dialog.getByRole('combobox',{name,exact:true});
    const fit=async()=>expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    const table=dialog.getByRole('table',{name:'Search results by source'});
    await action('Run now').click();
    await expect(table.getByRole('row').filter({hasText:'Hacker News'}).getByRole('cell')).toHaveText(['12','1','11','0']);
    await expect(table).toContainText('Unavailable');
    await fit();
    await action('Inspect results').click();
    await expect(dialog.getByText('Showing 20 of 24 finds')).toBeVisible();
    await action('Show more').click();
    await expect(dialog.getByText('Showing 24 of 24 finds')).toBeVisible();
    await filter('Status').selectOption('Filtered out');
    await filter('Source').selectOption('dev');
    await expect(dialog.getByText(/No matching finds/)).toBeVisible();
    await filter('Source').selectOption('hn');
    await dialog.getByLabel('Search finds').fill('sale');
    await dialog.locator('summary').filter({hasText:'sale'}).click();
    await expect(dialog.getByText(/Excluded.*sale/)).toBeVisible();
    await expect(dialog.getByText(/9 points.*0 comments/)).toBeVisible();
    await expect(dialog.getByRole('link',{name:/news.ycombinator.com/})).toHaveAttribute('href','https://news.ycombinator.com/item?id=1');
    await expect(action('Review find')).toHaveCount(0);
    await fit();
    await action('All saved finds').click();
    await dialog.locator('summary').first().click();
    await action('Review find').click();
    await action('Keep').click();
    await expect(table.getByRole('row').filter({hasText:'Hacker News'}).getByRole('cell').last()).toHaveText('5');
    await action('All saved finds · 5').click();
    await filter('Status').selectOption('Kept');
    await dialog.locator('summary').first().click();
    await expect(dialog.getByRole('heading',{name:'Case history'})).toBeVisible();
    await fit();
    await action('History').click();
    await dialog.getByText('Results by source',{exact:true}).click();
    await expect(table).toBeVisible();
    expect(reads).toBe(3);
  } finally { db.close(); }
});
