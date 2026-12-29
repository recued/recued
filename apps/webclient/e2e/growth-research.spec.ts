import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import type { AutomationStatus, GrowthCommand, GrowthView } from '@recued/contracts';
import { createGrowth } from '../../../backend/server/src/ai-automation/growth.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

// Keep all five tools in the same book. The saved post and later exchange
// must never inflate the report or supply words for the verified story.
async function withHistory({command}:ReturnType<typeof createGrowth>,v:GrowthView) {
  v=await command({action:'capture',revision:v.revision,title:'Printing a roster',url:'https://manual.example/print',excerpt:'Print a weekly view.'});
  const id=v.cases.find(c=>c.source==='owner')!.id;
  v=await command({action:'choose',revision:v.revision,decision:{kind:'keep',id}});
  const work=v.daily!.work[0]!.id, proof=v.profile!.evidence[0]!;
  v=await command({action:'work',work,revision:v.revision,change:{kind:'destination',additional:false,
    route:{name:'Journal',url:'https://journal.example/print',audience:'Nurses',channel:'article',
      format:'text',rules:'By hand',policy:'human',step:'Read the guide',proof}}});
  for(const kind of ['action','reply'] as const) v=await command({action:'outcome',revision:v.revision,
    entry:{work,kind,date:'2026-12-11',note:'Journal '+kind}});
  v=await command({action:'follow',revision:v.revision,change:{kind:'save',work,date:'2026-12-15',
    question:'How can Lee print it?',next:'Check the printer'}});
  v=await command({action:'standout',revision:v.revision,change:{kind:'save',comparable:true,
    input:{publisher:'Nursing',url:'https://nursing.example/post',lesson:'Private comparison',metric:'views',
      count:40,prior:[2,8,6,10,4],ageHours:24}}});
  v=await command({action:'library',revision:v.revision,change:{kind:'import',
    library:{name:'Roster',revision:'1',notes:'Staff notes',entries:[{section:'Print',name:'List',detail:'Staff list'}]}}});
  v=await command({action:'library',revision:v.revision,change:{kind:'idea',indexes:[0],question:'Who can print?',audience:'Managers'}});
  await command({action:'library',revision:v.revision,change:{kind:'verify',id:v.daily!.ideas![0]!.id,title:'Sharing the rota',fact:proof}});
}

test('save the words of one public question on a phone, correct them and remove them on desktop',async({page})=>{
  const db=new Database(':memory:');
  try {
    const now=Date.parse('2026-12-15T10:00:00Z'),key=randomBytes(32);
    const quote='We still swap shifts on paper.';
    const sources=[
      {url:'https://east.example/shifts',title:'Rostering for overnight swaps?',excerpt:quote+' It takes hours.'},
      {url:'https://west.example/swaps',title:'Can rostering prevent overnight swaps?',excerpt:'I cannot use a shared workbook.'},
    ];
    const growth=createGrowth({db,workspace:'words',key:()=>key,now:()=>now,installed:()=>4,available:()=>true,
      reads:()=>true,supportsFeeds:()=>true,activate:()=>false,ai:()=>false,
      fetch:async(_,term)=>sources.filter(s=>s.url.startsWith(new URL(term).origin+'/')),
      generate:async()=>{throw Error('Unexpected model call');}});
    const start=await growth.command({action:'save',revision:0,profile:{
      business:'Clinic',website:'https://clinic.example',audience:'Night nurses',voice:'Plain English',
      topics:['rostering'],competitors:[],sources:['feed'],feeds:['https://east.example/feed','https://west.example/feed'],
      channels:['article'],evidence:[{fact:'We share a roster.',url:'https://clinic.example/guide'}],
      review:{goal:'conversations',capacity:2},model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone:'UTC',
      responses:false,plan:false,performance:false}});
    const review=await growth.command({action:'run',revision:start.revision,check:'discover'});
    expect(review.daily!.problems?.[0]?.cases).toHaveLength(2);
    await withHistory(growth,review);
    let legacy=false;
    await page.context().exposeFunction('__researchCommand',async (cmd:GrowthCommand)=>{
      const view=await growth.command(cmd);
      if(legacy && view.daily) {
        delete view.daily.researchView;
        delete view.daily.standoutView;
        delete view.daily.followView;
      }
      return view;
    });
    await page.context().addInitScript(at=>{
      const status:AutomationStatus={version:3,zone:'UTC',now:at,starts:[],reviews:[],jobs:[],can_preview:false,
        growth:{state:'manual',business:'Clinic',ready:1}};
      const call=(window as unknown as {__researchCommand:(cmd:GrowthCommand)=>Promise<unknown>}).__researchCommand;
      Object.assign(window,{__connectionsFixture:async(method:string,cmd:GrowthCommand)=>{
        if(method==='ai_automation.request.status') return {result:status};
        if(method==='ai_automation.request.growth') return {result:await call(cmd)};
        if(method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      }});
    },now);
    await page.setViewportSize({width:390,height:820});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    const open=page.getByRole('button',{name:/audience growth/i}).first();
    await open.click();
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const button=(name:string)=>dialog.getByRole('button',{name,exact:true});
    const example=dialog.getByText('“'+sources[0]!.excerpt+'”',{exact:true}).locator('..');
    await expect(example.getByRole('link')).toHaveAttribute('href',sources[0]!.url);
    await example.getByRole('button',{name:'Save wording'}).click();
    const words=dialog.getByLabel('Exact words');
    await expect(words).toHaveValue(sources[0]!.excerpt);
    await words.fill(quote);
    await dialog.getByLabel('What do these words describe?').selectOption('workaround');
    const note='Use <night shift> in my example';
    await dialog.getByLabel('Private note').fill(note);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await button('Save wording').click();
    await expect(dialog.getByText('“'+quote+'”',{exact:true})).toBeVisible();
    await button('Back to review').click();
    await expect(dialog.getByText(note,{exact:false})).toHaveCount(0);
    await button('Private follow-up due').click();
    await expect(dialog.getByText(/Check the printer/)).toBeVisible();
    await button('History').click();
    await expect(dialog.getByRole('heading',{name:'Compare results'})).toBeVisible();
    await expect(dialog.getByText(/1 of 1 in time/)).toHaveCount(2);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await button('Ideas').click();
    await button('Plan a story or Short').click();
    await expect(dialog.getByRole('article')).toContainText('We share a roster.');
    await expect(dialog).not.toContainText(/night shift|Private comparison|Check the printer|swap shifts on paper/);
    await dialog.getByRole('button',{name:/^Review ·/}).click();
    await page.setViewportSize({width:1280,height:840});
    await button('Audience research').press('Enter');
    await expect(dialog.getByText(note,{exact:false})).toBeVisible();
    await button('Edit wording').click();
    await words.fill('It takes hours.');
    await dialog.getByLabel('What do these words describe?').selectOption('problem');
    await dialog.getByLabel('Private note').fill('');
    await button('Save correction').click();
    await expect(dialog.getByText('“It takes hours.”')).toBeVisible();
    await expect(dialog.getByText(note,{exact:false})).toHaveCount(0);
    await button('Edit wording').click();
    page.once('dialog',dialog=>dialog.accept());
    await button('Remove wording').click();
    await expect(dialog.getByText(/0 \/ 30 saved/)).toBeVisible();
    await dialog.getByRole('button',{name:/^Review ·/}).click();
    await button('Compare posts').click();
    await expect(dialog.getByText('Private comparison')).toBeVisible();
    await button('Close').click();
    legacy=true;
    await open.click();
    await expect(dialog.getByRole('heading',{name:'Questions that keep coming up'})).toBeVisible();
    await expect(dialog.getByRole('button',{name:/Audience research|Save wording|Compare posts|Private follow-ups/})).toHaveCount(0);
  } finally {db.close();}
});
