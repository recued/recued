import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import { RpcError, parseMailDraftCreate, type MailDraftCreateRequest } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { createAutomationRequests } from '../../../backend/server/src/ai-automation/automation-requests.js';
import { createRecipeStore } from '../../../backend/server/src/recipe-store.js';
import { createManifestRegistry } from '../../../backend/server/src/manifest-loader.js';
import { createScheduleStore } from '../../../backend/server/src/schedule-store.js';
import { createScheduler } from '../../../backend/server/src/scheduler.js';
import { createGrowth } from '../../../backend/server/src/ai-automation/growth.js';
import { makeAutomationRequestHandlers } from '../../../backend/server/src/ai-automation/request-rpc-handler.js';
import type { WsClient } from '../../../backend/server/src/ws-server.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('an owner rehearses, runs and schedules a private growth check, then reviews one pitch in Today',async ({ page })=>{
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    const at=Date.parse('2026-12-21T07:30-08:00');
    const key=randomBytes(32);
    const queries:string[]=[];
    const drafts:MailDraftCreateRequest[]=[];
    const external:string[]=[];
    let mailbox='me@example.com';
    let installed:number|undefined=1;
    const recipe_id='create-post-draft-wordpress';
    const growth=createGrowth({ db,workspace:'own',key:()=>key,now:()=>at,installed:()=>installed,available:()=>true,
      reads:()=>true,activate:()=>true,ai:()=>false,generate:async()=>{ throw new Error('No model'); },
      fetch:async (read,term)=>{
        queries.push(read+' '+term);
        return {results:[{collectionId:1,collectionName:'Bakery owners <b>weekly</b>',
          collectionViewUrl:'https://podcasts.apple.com/us/podcast/sample/id1',artistName:'The local newsletter'}]};
      } });
    const service=createAutomationRequests({db,work,workspace:'own',growth,key:()=>key,owner:()=>{},
      now:()=>at,zone:()=> 'America/Los_Angeles',allow:()=>true,mayRead:()=>true});
    const handlers=makeAutomationRequestHandlers(service)!.handlers;
    const owner:WsClient={ws:null,realm:'test',instance_id:'phone',client_kind:'webclient',
      display_name:'Owner',connected_at:at,client_token_id:'paired-phone'};
    await page.context().exposeFunction('__growthCheck',async (method:string,args:Record<string,unknown>)=>{
      if (method==='packs.list') return {result:{packs:[],installed_versions:[{slug:'wordpress',publisher:'recued-core',version:2}]}};
      if (method==='recipe.get' && args.recipe_id===recipe_id) return {result:{recipe:{
        recipe_id,pack_slug:'wordpress',publisher_id:'recued-core',recipe_hash:'changed-wp',version:2,recipe:{
          recipe_id,version:2,ttl:0,metadata:{name:'Draft a post',author:'recued-core',description:'Draft',tags:[],supported_platforms:['wordpress']},
          variables:{title:{type:'string',label:'Post title'},content:{type:'string',label:'Content'},
            status:{type:'enum',options:['draft','publish'],default:'draft'}},steps:[{id:'post',op:'recued-core.wordpress.post.create',args:{'body.status':'publish'}}],output:{render:[]},
        },
      }}};
      if (method==='collection.mail.list') return {result:{instances:[{slug:'editor',send_capable:true,account_email:mailbox}]}};
      if (method==='mail.drafts.create') {
        drafts.push(parseMailDraftCreate(args));
        return {result:{draft_id:'local'}};
      }
      if (['execute','preapproval.prepare','mail.send','recipe.run'].includes(method)) external.push(method);
      if (!Object.hasOwn(handlers,method)) return;
      return { result:await handlers[method as keyof typeof handlers](args as never,owner) };
    });
    await page.context().addInitScript(()=>{
      window.__connectionsFixture=(window as unknown as {__growthCheck:NonNullable<Window['__connectionsFixture']>}).__growthCheck;
    });
    await page.setViewportSize({width:375,height:780});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
    await page.getByRole('button',{name:'Set up audience growth'}).click();
    await dialog.getByLabel('Business or project').fill('Dawn & Flour');
    await dialog.getByLabel('Website').fill('https://example.org');
    await dialog.getByLabel('Audience',{exact:true}).fill('Bakery managers');
    await dialog.getByLabel('Topics ·').fill('Bakery');
    await dialog.getByLabel('Verified fact 1').fill('We share the daily bake list.');
    await dialog.getByLabel('Source link 1').fill('https://example.org/list');
    await expect(dialog.getByLabel('Daily discovery')).toHaveValue('08:00');
    await click('Try a rehearsal');
    await expect(dialog.getByText('Rehearsal · examples only')).toBeVisible();
    expect(queries).toEqual([]);
    expect(growth.summary()?.state).toBe('setup');
    await click('Save for manual use');
    await click('Run now');
    await expect(dialog.getByText('Bakery owners weekly',{exact:true})).toBeVisible();
    expect(queries).toEqual(['podcasts Bakery']);
    expect(growth.summary()?.state).toBe('manual');
    await click('Preview schedule');
    await click('Switch on schedule');
    await expect(dialog.getByText(/Next check/)).toBeVisible();
    expect(growth.summary()?.next).toBe(Date.parse('2026-12-21T08:00-08:00'));
    await click('View schedule');
    await click('Pause schedule');
    await click('Schedule paused');
    await click('Resume schedule');
    await expect(dialog.getByText(/Next check/)).toBeVisible();
    await click('Close');
    await page.goto(HARNESS_URL+'?automation=rules#today');
    await page.getByRole('button',{name:'Review audience growth'}).click();
    await click('Plan an article');
    await click('Review article');
    await expect(dialog.getByLabel('Draft title')).toHaveValue(/How to evaluate Bakery/);
    await click('Creator pitch');
    await expect(dialog.getByLabel('Draft text')).toHaveValue(/example.org\/list/);
    await dialog.getByLabel('Draft text').fill('Would a bakery walkthrough be useful?');
    await click('Save edits');
    await click('Review next step');
    expect(drafts).toHaveLength(0);
    await dialog.getByLabel('Editorial contact').fill('editor@example.org');
    mailbox='new@example.com';
    await click('Save draft in Mail');
    await expect(dialog.getByText(/The sender changed/)).toBeVisible();
    expect(drafts).toHaveLength(0);
    mailbox='me@example.com';
    await click('Save draft in Mail');
    await expect(dialog.getByRole('link',{name:'Open Mail'})).toBeVisible();
    expect(drafts).toMatchObject([{content:{sender_mail_instance:'editor',to:['editor@example.org'],
      body:'Would a bakery walkthrough be useful?',body_format:'text'}}]);
    expect((await growth.command({action:'get'})).cases[0]!.events).toEqual([]);
    await click('Remind me in 3 days');
    await expect(dialog.getByText('Reminder set for three days from now.')).toBeVisible();
    await click('History');
    await click('Review performance');
    await expect(dialog.getByText(/7 days · 1 opportunity/)).toBeVisible();
    await click('Review · 0');
    await dialog.getByText(/Following up and reviewed/).click();
    await expect(dialog.getByRole('button',{name:/Bakery owners weekly/})).toBeVisible();
    await click('History');
    await click('Review article');
    await expect(dialog.getByLabel('Draft title')).toHaveValue(/How to evaluate Bakery/);
    await dialog.getByLabel('Draft text').fill('Article <script> [shortcode]');
    await click('Save edits');
    await expect(dialog.getByText('Compare sources')).toHaveCount(0);
    await click('Setup');
    await dialog.getByLabel('Verified fact 1').fill('The bake list is now weekly.');
    await click('Save and switch to manual');
    await click('History');
    await click('Review article');
    await expect(dialog.getByLabel('Draft text')).toHaveValue('Article <script> [shortcode]');
    await dialog.getByText('Compare sources').click();
    const comparison=dialog.locator('details').filter({hasText:'Compare sources'});
    await expect(comparison).toContainText('We share the daily bake list.');
    await expect(comparison).toContainText('The bake list is now weekly.');
    await click('Review next step');
    await expect(dialog.getByText('A fact or source changed in Setup')).toBeVisible();
    await click('Review WordPress draft');
    await expect(dialog.getByRole('alert')).toContainText('Check the installed WordPress recipe');
    await expect(dialog.getByRole('button',{name:'Copy text'})).toBeVisible();
    await click('Close');
    installed=undefined;
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    await page.getByRole('button',{name:'Manage saved growth data'}).click();
    await expect(dialog.getByText(/Reinstall the full pack/)).toBeVisible();
    await expect(dialog.getByText(/Bakery owners/)).toHaveCount(0);
    page.once('dialog',confirmation=>confirmation.accept());
    await click('Clear all growth data');
    await expect(dialog).toHaveCount(0);
    expect(growth.summary()).toBeUndefined();
    installed=2;
    expect(await growth.command({action:'get'})).toMatchObject({state:'setup',cases:[],history:[]});
    expect(external).toEqual([]);
  } finally { db.close(); }
});

test('a paired owner turns a private feature into a kept tutorial, then checks Friday results',async({page})=>{
  const db=new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    let at=Date.parse('2026-12-21T07:30-08:00');
    const key=randomBytes(32),zone='America/Los_Angeles';
    const reads:string[]=[],writes:string[]=[];
    const growth=createGrowth({db,workspace:'own',key:()=>key,now:()=>at,installed:()=>2,supportsFeeds:()=>true,
      available:()=>true,reads:()=>true,activate:()=>true,ai:()=>false,
      generate:async()=>{writes.push('model'); throw new Error('No model');},
      fetch:async(read,term)=>{
        reads.push(read+' '+term);
        return term.includes('news.example')
          ? [{title:'Baking schedules for small shops',url:'https://news.example/planning',excerpt:'How early to start?'}]
          : [{title:'How do baking schedules change on holidays?',url:'https://bakers.example/holiday',excerpt:'The shop opens late.'}];
      }});
    const owner:WsClient={ws:null,realm:'test',instance_id:'paired',client_kind:'webclient',display_name:'Owner',
      connected_at:at,client_token_id:'paired-test'};
    const service=createAutomationRequests({db,work:createWorkEntityStore(db),workspace:'own',growth,key:()=>key,
      owner:client=>{if(client.instance_id!==owner.instance_id) throw new Error('Owner required');},
      now:()=>at,zone:()=>zone,allow:()=>true,mayRead:()=>true});
    const handlers=makeAutomationRequestHandlers(service)!.handlers;
    // A private, empty directory for this test. No marketplace files are needed.
    const emptyCatalog=test.info().outputPath('empty-catalog');
    const scheduler=createScheduler({store:createScheduleStore(db),now:()=>at,isVaultUnlocked:()=>true,
      executeDeps:{automationRequests:service,recipeStore:createRecipeStore(emptyCatalog),
        executorConfig:{manifests:createManifestRegistry(emptyCatalog)},baseVault:{}}});
    await page.context().exposeFunction('__growthWeek',async(method:string,args:Record<string,unknown>)=>{
      if(method==='packs.list') return {result:{packs:[],installed_versions:[]}};
      if(['execute','preapproval.prepare','mail.send','mail.drafts.create','recipe.run'].includes(method)) writes.push(method);
      if(!Object.hasOwn(handlers,method)) return;
      try {
        return {result:await handlers[method as keyof typeof handlers](args as never,owner)};
      } catch(error) {
        if(error instanceof RpcError) return {error:{code:error.code,message:error.message}};
        throw error;
      }
    });
    await page.context().addInitScript(()=>{
      window.__connectionsFixture=(window as unknown as {__growthWeek:NonNullable<Window['__connectionsFixture']>}).__growthWeek;
    });
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
    const fill=(label:string,value:string)=>dialog.getByLabel(label,{exact:true}).fill(value);
    await page.getByRole('button',{name:'Set up audience growth'}).click();
    await fill('Business or project','Baker');
    await fill('Website','https://baker.example');
    await fill('Audience','Small shops');
    await dialog.getByLabel('Topics ·').fill('Baking');
    await fill('Verified fact 1','We share a morning schedule.');
    await fill('Source link 1','https://baker.example/about');
    await dialog.getByLabel('Use the new daily review').check();
    const select=(name:string)=>dialog.getByRole('combobox',{name,exact:true});
    await select('Focus').selectOption('custom');
    await fill('Your focus','Host baking workshops');
    await select('Measure success by').selectOption('milestone');
    await fill('Custom result name','Booked workshop');
    await fill('Weekly target','2');
    await dialog.getByText('Draft review steps · optional').click();
    await dialog.getByLabel('One step per line').fill('Confirm ingredient list');
    await dialog.getByLabel('Apple Podcasts').uncheck();
    await dialog.getByLabel('Publication feeds').check();
    await dialog.getByLabel('Public RSS or Atom').fill('https://news.example/feed\nhttps://bakers.example/rss');
    await fill('Time zone',zone);
    await dialog.getByLabel('Mondays').check();
    await dialog.getByLabel('Fridays').check();
    await click('Try a rehearsal');
    await click('Save for manual use');
    await click('Ideas');
    await dialog.getByLabel('Markdown file').setInputFiles({name:'Catalog.md',mimeType:'text/markdown',
      buffer:Buffer.from('# Bakery\n## Production\n- **Baking schedules** — private production note\n## Later\n- **Planned** — Private')});
    await click('Preview sections');
    await dialog.getByLabel('Bakery / Later').uncheck();
    await click('Save selected sections');
    await dialog.getByLabel(/Baking schedules ·/).check();
    await fill('Reader question','How to plan tomorrow’s baking?');
    await click('Save idea');
    await dialog.getByText('Verify a claim',{exact:true}).click();
    await fill('Public title','Planning a morning bake');
    await fill('Public fact','Our morning list includes first bake times.');
    await fill('Public proof','https://baker.example/list');
    await click('I verified this claim');
    await click('Keep for planning');
    await click('Open contribution');
    await fill('Destination name','Baker journal');
    await dialog.getByLabel('Writing rules').selectOption('assisted');
    await fill('Guidelines link or invitation note','Private editorial note');
    await fill('What should the reader do next?','Compare your first bake.');
    await click('Confirm destination');
    await click('Schedule');
    await click('Switch on schedule');
    await expect(dialog.getByText(/Next check/)).toBeVisible();
    expect(reads).toEqual([]);
    await click('Close');
    at=Date.parse('2026-12-21T08:01-08:00');
    await scheduler.tick();
    expect(reads).toEqual(['feed https://news.example/feed','feed https://bakers.example/rss']);
    await page.setViewportSize({width:375,height:780});
    await page.goto(HARNESS_URL+'?automation=rules#today');
    await page.getByRole('button',{name:'Review audience growth'}).click();
    const repeat=dialog.locator('section').filter({hasText:'These questions share'}).last();
    await expect(repeat.getByRole('link',{name:/Baking schedules for small shops/})).toHaveAttribute('href','https://news.example/planning');
    await expect(repeat.getByRole('link',{name:/schedules change on holidays/})).toHaveAttribute('href','https://bakers.example/holiday');
    await repeat.getByRole('button',{name:'Separate question'}).last().press('Enter');
    await expect(repeat).toHaveCount(0);
    await click('Review contribution');
    await expect(dialog.getByLabel('Draft text')).toHaveValue(/first bake times/);
    await expect(dialog.getByLabel('Draft text')).not.toHaveValue(/private/i);
    await expect(dialog.getByText('Confirm ingredient list')).toBeVisible();
    await expect(dialog.getByRole('button',{name:'Review next step'})).toHaveCount(0);
    await click('Mark done');
    await click('Review next step');
    await expect(dialog.getByRole('button',{name:'Copy text'})).toBeVisible();
    // Another owner tab changes the review after the handoff screen opened.
    const current=await growth.command({action:'get'});
    await growth.command({action:'work',revision:current.revision,work:current.daily!.work[0]!.id,change:{kind:'remind',days:3}});
    await click('Copy text');
    await expect(dialog.getByRole('alert')).toContainText(/review changed/i);
    await expect(dialog.getByRole('alert')).not.toContainText(/clipboard/i);
    await click('Reload');
    await click('History');
    await expect(dialog.getByText('No recorded results.',{exact:true})).toHaveCount(2);
    await click('Review contribution');
    await click('Record action or result');
    await fill('Short note','Published in the journal');
    await click('Save result');
    await expect(dialog.getByLabel('Draft text')).toHaveAttribute('readonly','');
    await click('Close');
    at=Date.parse('2026-12-25T08:01-08:00');
    await scheduler.tick();
    await page.reload();
    await page.getByRole('button',{name:'Review audience growth'}).click();
    await click('History');
    await expect(dialog.getByText('Sent or published 1',{exact:true})).toHaveCount(2);
    await click('Review contribution');
    await click('Record action or result');
    await dialog.getByRole('combobox',{name:'Result',exact:true}).selectOption('reply');
    await fill('Short note','A reader asked to see the bake list.');
    await click('Save result');
    await click('History');
    await expect(dialog.getByText(/Relevant reply 1/)).toHaveCount(2);
    await click('Review contribution');
    await dialog.getByRole('button',{name:'Correct',exact:true}).first().click();
    await dialog.getByRole('combobox',{name:'Result',exact:true}).selectOption('invitation');
    await dialog.getByRole('textbox',{name:'Short note'}).fill('Invited to demonstrate our list.');
    await click('Save correction');
    await click('History');
    await expect(dialog.getByText(/Invitation 1/)).toHaveCount(2);
    await expect(dialog.getByText(/Relevant reply 1/)).toHaveCount(0);
    await click('Ideas');
    await expect(dialog.getByText(/Invitation · 2026-12-25/)).toHaveCount(1);
    await click('Open contribution · Baker journal');
    await expect(dialog.getByLabel('Draft text')).toHaveAttribute('readonly','');
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await click('Record action or result');
    await select('Result').selectOption({label:'Booked workshop'});
    await fill('Short note','Confirmed the date with the editor.');
    await click('Save result');
    await click('History');
    await expect(dialog.getByText(/Booked workshop · 1 \/ 2 distinct actions/)).toBeVisible();
    const original=await growth.command({action:'get'});
    await click('New campaign');
    await expect(dialog.getByLabel('Business or project')).toHaveValue('');
    await fill('Campaign name','Catering');
    await fill('Business or project','Baker');
    await fill('Website','https://baker.example');
    await fill('Audience','Event planners');
    await dialog.getByLabel('Topics ·').fill('Lunch');
    await fill('Verified fact 1','Lunch menus change weekly.');
    await fill('Source link 1','https://baker.example/menu');
    await dialog.getByLabel('Apple Podcasts').uncheck();
    await dialog.getByLabel('Fridays').check();
    await click('Try a rehearsal');
    await click('Save for manual use');
    await expect(dialog.getByText('Manual runs only')).toBeVisible();
    await expect(dialog.getByText(/Host baking workshops/)).toHaveCount(0);
    await click('Ideas');
    await expect(dialog.getByText(/Baking schedules/)).toHaveCount(0);
    await click('Schedule');
    await click('Switch on schedule');
    await expect(dialog.getByText(/Next check/)).toBeVisible();
    expect(growth.summary()?.scheduled).toBe(2);
    const campaign=select('Campaign');
    const saved=await campaign.inputValue();
    await campaign.selectOption('default');
    await expect(dialog.getByText(/Host baking workshops/)).toBeVisible();
    await expect(dialog.getByText(/Weekly target · Booked workshop · 1 \/ 2/)).toBeVisible();
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await campaign.selectOption(saved);
    await expect(campaign).toHaveValue(saved);
    await click('Setup');
    await dialog.getByText('Clear this review').click();
    page.once('dialog',confirmation=>confirmation.accept());
    await click('Delete this campaign');
    await expect(dialog).toHaveCount(0);
    expect(await growth.command({action:'get'})).toEqual(original);
    expect(writes).toEqual([]);
  } finally { db.close(); }
});

test('the draft and its original find open the same reply history',async({page})=>{
  const db=new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const at=Date.parse('2026-12-21T07:30-08:00'),key=randomBytes(32),zone='America/Los_Angeles';
    const growth=createGrowth({db,workspace:'own',key:()=>key,now:()=>at,installed:()=>4,
      available:()=>true,reads:()=>true,activate:()=>true,ai:()=>false,
      generate:async()=>{throw Error('No model');},fetch:async()=>{throw Error('No public reads');}});
    const proof={fact:'We share a morning plan.',url:'https://baker.example/plan'};
    let v=await growth.command({action:'save',revision:0,profile:{
      review:{goal:'conversations',capacity:3,success:{kind:'reply',target:2}},business:'Baker',website:'https://baker.example',
      audience:'Small shops',voice:'Plain English',topics:['baking'],competitors:[],sources:[],channels:['reply'],
      evidence:[proof],model:'off',daily_calls:0,daily_tokens:0,time:'08:00',zone,responses:false,plan:false,performance:false}});
    const url='https://forum.example/baking';
    v=await growth.command({action:'capture',revision:v.revision,url,title:'Morning baking?',excerpt:'When to start?'});
    v=await growth.command({action:'choose',revision:v.revision,decision:{kind:'keep',id:v.cases[0]!.id}});
    const work=v.daily!.work[0]!.id;
    v=await growth.command({action:'work',revision:v.revision,work,change:{kind:'destination',additional:false,
      route:{name:'Morning forum',url,channel:'reply',policy:'assisted',audience:'Bakers',format:'text',rules:'Help first',step:'Check the plan',proof}}});
    await growth.command({action:'work',revision:v.revision,work,change:{kind:'prepare'}});
    const service=createAutomationRequests({db,work:createWorkEntityStore(db),workspace:'own',growth,key:()=>key,
      owner:()=>{},now:()=>at,zone:()=>zone,allow:()=>true,mayRead:()=>true});
    const handlers=makeAutomationRequestHandlers(service)!.handlers;
    const owner:WsClient={ws:null,realm:'test',instance_id:'paired',client_kind:'webclient',display_name:'Owner',
      connected_at:at,client_token_id:'paired-test'};
    await page.context().exposeFunction('__growthReply',async(method:string,args:Record<string,unknown>)=>{
      if(method==='packs.list') return {result:{packs:[],installed_versions:[]}};
      if(Object.hasOwn(handlers,method)) return {result:await handlers[method as keyof typeof handlers](args as never,owner)};
    });
    await page.context().addInitScript(()=>{
      window.__connectionsFixture=(window as unknown as {__growthReply:NonNullable<Window['__connectionsFixture']>}).__growthReply;
    });
    await page.setViewportSize({width:390,height:820});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    await page.getByRole('button',{name:/audience growth/i}).first().click();
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
    await click('Open contribution');
    await click('Review next step');
    await click('Record reply use');
    const choice=dialog.getByRole('combobox',{name:'Result',exact:true});
    await choice.selectOption({label:'Rewrote and posted'});
    await dialog.getByLabel(/Private note/).fill('Shortened the instructions');
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await click('Save result');
    await click('Review source');
    await expect(dialog.getByText('Rewrote and posted',{exact:true})).toBeVisible();
    await page.setViewportSize({width:1280,height:840});
    await click('Record a response');
    await choice.selectOption({label:'Relevant reply'});
    await dialog.getByLabel(/Private note/).fill('They asked about proofing');
    await click('Save result');
    await click('History');
    await expect(dialog.getByText(/Relevant reply · 1 \/ 2 distinct actions/)).toBeVisible();
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  } finally { db.close(); }
});

test('AI sorts what a search in named GitHub projects finds, and the owner brings one back on a phone',async({page})=>{
  const db=new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const at=Date.parse('2026-12-21T07:30-08:00'),key=randomBytes(32),zone='America/Los_Angeles';
    const asked:string[]=[];
    const issue=(n:number,title:string)=>({html_url:'https://github.com/acme/ovens/issues/'+n,title,body:'About baking.',state:'open',
      user:{type:'User'},created_at:new Date(at-n*3600000).toISOString()});
    const growth=createGrowth({db,workspace:'own',key:()=>key,now:()=>at,installed:()=>3,supportsGithub:()=>true,supportsFeeds:()=>true,
      available:()=>true,reads:()=>true,activate:()=>true,ai:()=>true,
      generate:async(input,authorize)=>{
        authorize();
        const finds=JSON.parse(input['llm.prompt'] as string).prior_tool_calls[1].result.finds as {n:number;title:string}[];
        return {body:{finds:finds.map(({n,title})=>title.endsWith('?')?{n,pile:'answer',why:'They want a morning plan.'}:{n,pile:'none',why:'Only a release.'})},
          usage:{total_tokens:900}};
      },
      fetch:async(read,term)=>{ asked.push(read+' '+term); return {items:[issue(1,'Baking release notes'),issue(2,'When do you start baking?')]}; }});
    const service=createAutomationRequests({db,work:createWorkEntityStore(db),workspace:'own',growth,key:()=>key,owner:()=>{},
      now:()=>at,zone:()=>zone,allow:()=>true,mayRead:()=>true});
    const handlers=makeAutomationRequestHandlers(service)!.handlers;
    const owner:WsClient={ws:null,realm:'test',instance_id:'phone',client_kind:'webclient',display_name:'Owner',connected_at:at,client_token_id:'paired'};
    await page.context().exposeFunction('__growthSort',async(method:string,args:Record<string,unknown>)=>{
      if(method==='packs.list') return {result:{packs:[],installed_versions:[]}};
      if(method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
      if(!Object.hasOwn(handlers,method)) return;
      return {result:await handlers[method as keyof typeof handlers](args as never,owner)};
    });
    await page.context().addInitScript(()=>{
      window.__connectionsFixture=(window as unknown as {__growthSort:NonNullable<Window['__connectionsFixture']>}).__growthSort;
    });
    await page.setViewportSize({width:375,height:780});
    await growth.command({action:'save',revision:0,profile:{review:{goal:'conversations',capacity:3},business:'Baker',website:'https://baker.example',
      audience:'Small shops',voice:'Plain English',topics:['baking'],competitors:[],sources:['github'],github:{projects:['acme/ovens'],replies:true},sort:true,
      channels:['reply'],evidence:[{fact:'We share a morning plan.',url:'https://baker.example/plan'}],model:'free_pool',daily_calls:3,daily_tokens:30000,
      time:'08:00',zone,responses:false,plan:false,performance:false}});
    await page.goto(HARNESS_URL+'?automation=rules#automation');
    const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
    const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
    await page.getByRole('button',{name:/audience growth/i}).first().click();
    await click('Setup');
    // Other projects have other rules, so the owner confirms again.
    await expect(dialog.getByLabel('I checked that these projects allow')).toBeChecked();
    await dialog.getByLabel('Public GitHub projects').fill('acme/ovens\nacme/flour');
    await expect(dialog.getByLabel('I checked that these projects allow')).not.toBeChecked();
    await expect(dialog.getByLabel('Let AI sort new finds')).toBeChecked();
    await dialog.getByLabel('Draft with').selectOption('off');
    await expect(dialog.getByLabel('Let AI sort new finds')).toBeHidden();
    await dialog.getByLabel('Draft with').selectOption('free_pool');
    await dialog.getByLabel('GitHub issues').uncheck();
    await expect(dialog.getByLabel('Public GitHub projects')).toBeHidden();
    await dialog.getByLabel('GitHub issues').check();
    await click('Save for manual use');
    await click('Run now');
    expect(asked).toEqual(['github "baking" is:issue is:open repo:acme/ovens repo:acme/flour']);
    await expect(dialog.getByText('Answer it there · They want a morning plan.')).toBeVisible();
    await expect(dialog.getByRole('link',{name:/Baking release notes/})).toBeHidden();
    await dialog.getByText('Set aside by AI · 1').click();
    await expect(dialog.getByText('Only a release.')).toBeVisible();
    await click('Bring back');
    await expect(dialog.getByRole('link',{name:/Baking release notes/})).toBeVisible();
    await expect(dialog.getByRole('button',{name:'Keep',exact:true})).toBeVisible();
    await dialog.getByRole('button',{name:/^Review · /}).click();
    await expect(dialog.getByText('Answer it there · They want a morning plan.')).toBeVisible();
    await expect(dialog.getByText(/Set aside by AI/)).toHaveCount(0);
    // A reason travels through the delegated click handler and the paired RPC, including on mobile.
    const question=dialog.locator('section').filter({has:page.getByRole('link',{name:/When do you start baking/})}).last();
    await question.getByText('Other reasons to pass').click();
    await question.getByRole('button',{name:'Already answered'}).click();
    await dialog.getByText(/Later, filtered and reviewed/).click();
    await expect(dialog.getByText('Already answered',{exact:true}).filter({visible:true})).toHaveCount(1);
    await click('Undo feedback');
    await expect(question).toBeVisible();
    // Recording a promise is a local decision even when the project disallows assisted replies.
    await question.getByRole('button',{name:'Review',exact:true}).click();
    await dialog.getByLabel('What did you say or promise?').fill('Check the timer on Monday');
    await click('Record promise');
    await expect(dialog.getByText('Saved in this campaign. Nothing sent to GitHub.')).toBeVisible();
    const find=(await growth.command({action:'get'})).cases.find(c=>c.url.endsWith('/issues/2'));
    expect(find?.conversation).toMatchObject({state:'promised',note:'Check the timer on Monday'});
    expect(asked).toHaveLength(1);
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  } finally { db.close(); }
});
