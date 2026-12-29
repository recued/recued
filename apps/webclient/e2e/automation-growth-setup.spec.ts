import { expect, test } from '@playwright/test';
import type { AutomationStatus, GrowthCommand, GrowthProfile, GrowthView } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

// Keep the RPC boundary here. This walk exercises the actual Setup form, focus and field visibility.
for(const width of [390,1280]) test('daily discovery choices survive reopening Setup at '+width+'px',async({page})=>{
  const profile:GrowthProfile={
    business:'Loaf',website:'https://loaf.example',audience:'Bakers',voice:'Simple',topics:['ovens'],competitors:[],
    sources:['github'],github:{projects:['bakery/oven'],replies:true},channels:['reply'],model:'off',
    evidence:[{fact:'Scheduling',url:'https://loaf.example/how'}],daily_calls:3,daily_tokens:30000,
    zone:'UTC',time:'08:00',responses:false,performance:false,plan:false,
  };
  await page.context().addInitScript(initial=>{
    const view:GrowthView={state:'manual',campaign:'default',ready:0,revision:1,profile:initial,
      next_checks:{},cases:[],history:[],usage:{day:'2026-12-27',calls:0,tokens:0},can_read:true,can_schedule:true,
      can_github:true,can_feed:true,can_discussions:true,can_criteria:true,can_github_comments:true,running:false};
    const status:AutomationStatus={version:3,zone:'UTC',now:Date.now(),starts:[],reviews:[],jobs:[],can_preview:false,
      growth:{state:'manual',business:initial.business,ready:0}};
    Object.assign(window,{__connectionsFixture:async(method:string,args:GrowthCommand)=>{
      if(method==='ai_automation.request.status') return {result:status};
      if(method==='ai_automation.request.growth') {
        if(args.action==='save') view.profile=args.profile;
        if(args.action==='rehearse') return {result:{...view,profile:args.profile}};
        return {result:view};
      }
      if(method==='server.getLLMConfig') return {result:{config:{byok_slots:[]}}};
    }});
  },profile);
  await page.setViewportSize({width,height:820});
  await page.goto(HARNESS_URL+'?automation=rules#automation');
  const dialog=page.getByRole('dialog',{name:'Marketing & Audience Growth'});
  const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
  const field=(name:string)=>dialog.getByLabel(name,{exact:true});
  const choice=(name:string)=>dialog.getByRole('combobox',{name,exact:true});
  const criteria=dialog.locator('summary').filter({hasText:'Discovery criteria'});
  const all=field('Search all of public GitHub');
  const discussions=field('GitHub Discussions');
  const repos=dialog.getByRole('textbox',{name:/Public repositories for GitHub Discussions/});
  const feeds=field('Publication feeds');
  const urls=dialog.getByLabel('Public RSS or Atom feeds');
  const words=field('Keyword or phrase');
  const instructions=dialog.getByRole('textbox',{name:'Instructions for the sorter'});
  await page.getByRole('button',{name:/audience growth/i}).first().click();
  await click('Setup');
  await expect(criteria).toBeHidden();
  await field('Use the new daily review').check();
  await discussions.check();
  if(width===390) {
    await repos.fill('loaf/one\nloaf/two\nloaf/three\nloaf/four');
    await click('Try a rehearsal');
    await expect(repos).toBeFocused();
  }
  await repos.fill('bakers/recipes\nloaf/tools');
  if(width===1280) {
    await feeds.check();
    await urls.fill('https://loaf.example/posts.atom');
    await discussions.uncheck();
    await expect(repos).toBeHidden();
    await expect(urls).toBeVisible();
    await discussions.check();
  }
  await expect(dialog.getByLabel('I checked that these projects allow')).toBeChecked();
  await expect(all).not.toBeChecked();
  await all.check();
  await dialog.getByLabel('Public GitHub projects').clear();
  await expect(dialog.getByLabel('I checked that these projects allow')).toBeDisabled();
  await criteria.click();
  await field('Maximum age in days').fill('14');
  await choice('Age match').selectOption('prefer');
  await choice('Language').selectOption('es');
  await choice('Language match').selectOption('prefer');
  await words.first().fill('sourdough');
  await click('Add keyword');
  await expect(words.last()).toBeFocused();
  await words.last().fill('wood oven');
  await choice('Match').last().selectOption('require');
  await dialog.getByRole('button',{name:'Remove',exact:true}).first().click();
  await expect(words).toBeFocused();
  await choice('Issue status').selectOption('closed');
  await choice('Status match').selectOption('exclude');
  await field('Hours since last activity').fill('48');
  await choice('Activity match').selectOption('prefer');
  await field('Maximum replies').fill('0');
  await choice('Reply count match').selectOption('prefer');
  await choice('I already commented').selectOption('exclude');
  const login=field('My public GitHub username');
  if(width===390) {
    await criteria.click();
    await click('Save for manual use');
    await expect(login).toBeFocused();
  }
  await login.fill('bread-team');
  await field('Finds for AI to sort per day').fill('0');
  await instructions.fill('Look for questions about ovens.');
  await expect(field('Let AI sort new finds')).toBeHidden();
  await field('GitHub issues').uncheck();
  await expect(login).toBeHidden();
  await expect(repos).toBeVisible();
  await field('GitHub issues').check();
  await expect(login).toHaveValue('bread-team');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(width===390) await click('Try a rehearsal');
  await click('Save for manual use');
  await click('Setup');
  await expect(discussions).toBeChecked();
  await expect(repos).toHaveValue('bakers/recipes\nloaf/tools');
  if(width===1280) {
    await expect(feeds).toBeChecked();
    await expect(urls).toHaveValue('https://loaf.example/posts.atom');
  } else {
    await expect(feeds).not.toBeChecked();
    await expect(urls).toBeHidden();
  }
  await expect(all).toBeChecked();
  await criteria.click();
  await expect(field('Maximum age in days')).toHaveValue('14');
  await expect(choice('Age match')).toHaveValue('prefer');
  await expect(words).toHaveValue('wood oven');
  await expect(choice('Match')).toHaveValue('require');
  await expect(choice('Language')).toHaveValue('es');
  await expect(choice('Language match')).toHaveValue('prefer');
  await expect(login).toHaveValue('bread-team');
  await expect(choice('Issue status')).toHaveValue('closed');
  await expect(choice('Status match')).toHaveValue('exclude');
  await expect(field('Hours since last activity')).toHaveValue('48');
  await expect(choice('Activity match')).toHaveValue('prefer');
  await expect(field('Maximum replies')).toHaveValue('0');
  await expect(choice('Reply count match')).toHaveValue('prefer');
  await expect(field('Finds for AI to sort per day')).toHaveValue('0');
  await expect(instructions).toHaveValue('Look for questions about ovens.');
  await expect(choice('Draft with')).toHaveValue('off');
});
