import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import type { AutomationStatus, GrowthCommand } from '@recued/contracts';
import { createGrowth } from '../../../backend/server/src/ai-automation/growth.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('a verified idea opens a story and Short plan and returns to the same idea', async ({page}) => {
  const db = new Database(':memory:');
  try {
    const key = randomBytes(32);
    const growth = createGrowth({
      db, workspace:'story', key:()=>key, installed:()=>4, available:()=>true,
      reads:()=>false, activate:()=>false, ai:()=>false,
      generate:async()=>{ throw Error('Unexpected model call'); },
      fetch:async()=>{ throw Error('Unexpected public read'); },
    });
    const profile = await growth.command({action:'save',revision:0,profile:{
      business:'Bakery', website:'https://bakery.example', audience:'Small shops', voice:'Plain English',
      topics:['baking'], competitors:[], sources:[], channels:['article'], review:{goal:'conversations',capacity:2},
      evidence:[{fact:'Other campaign evidence.',url:'https://bakery.example/about'}],
      model:'off', daily_calls:0, daily_tokens:0, time:'08:00', zone:'UTC', responses:false, plan:false, performance:false,
    }});
    const library = {name:'Menu',revision:'1',notes:'Private order history',
      entries:[{section:'Day shift',name:'Oven sheet',detail:'Special order for Pat'}]};
    const imported = await growth.command({action:'library',revision:profile.revision,change:{kind:'import',library}});
    await growth.command({action:'library',revision:imported.revision,change:{
      kind:'idea',indexes:[0],question:'When does Pat need the first tray?',audience:'Our private group',
    }});
    await page.context().exposeFunction('__storyCommand', async (args:GrowthCommand)=>growth.command(args));
    await page.context().addInitScript(()=>{
      const status:AutomationStatus = {version:3,zone:'UTC',now:Date.now(),starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',business:'Bakery',ready:0}};
      const call = (window as unknown as {__storyCommand:(args:GrowthCommand)=>Promise<unknown>}).__storyCommand;
      Object.assign(window,{__connectionsFixture:async (method:string,args:GrowthCommand)=>{
        if(method==='ai_automation.request.status') return {result:status};
        if(method==='ai_automation.request.growth') return {result:await call(args)};
        if(method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      }});
    });
    await page.setViewportSize({width:1280,height:840});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    await page.getByRole('button',{name:/audience growth/i}).first().click();
    const dialog = page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const action = (name:string)=>dialog.getByRole('button',{name,exact:true});
    await action('Ideas').click();
    await dialog.getByText('Verify a claim',{exact:true}).click();
    await dialog.getByLabel('Public title').fill('When should the first bake start?');
    const result = 'The oven sheet shows the first bake time next to the pickup time.';
    await dialog.getByLabel('Public fact').fill(result);
    await dialog.getByLabel('Public proof').fill('https://bakery.example/sample');
    await action('I verified this claim').click();
    await expect(action('Plan a story or Short')).toBeVisible();
    const saved = await growth.command({action:'get'});
    expect(saved.daily?.ideas?.[0]?.public?.fact.fact).toBe(result);
    await action('Plan a story or Short').press('Enter');
    await expect(dialog.getByRole('heading',{name:'Short post idea'})).toBeVisible();
    await expect(dialog.getByText(result,{exact:false}).first()).toBeVisible();
    await expect(dialog).not.toContainText('Pat');
    await page.setViewportSize({width:390,height:820});
    await expect(dialog.getByRole('heading',{name:/Short plan/})).toBeVisible();
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await action('Back to idea').click();
    await expect(dialog.locator('[data-idea]')).toBeFocused();
    expect(await growth.command({action:'get'})).toEqual(saved);

    // Another tab changes the imported source while this one still shows the earlier claim.
    await growth.command({action:'library',revision:saved.revision,change:{
      kind:'import',library:{...library,revision:'2',notes:'New restrictions'},
    }});
    await action('Plan a story or Short').click();
    await expect(dialog.getByRole('alert')).toBeFocused();
    await expect(dialog.getByRole('article',{name:'Short post'})).toHaveCount(0);
    await action('Reload').click();
    await action('Ideas').click();
    await expect(dialog.getByText(/Source changed/)).toBeVisible();
    await expect(action('Plan a story or Short')).toHaveCount(0);
  } finally { db.close(); }
});
