import { expect, test, type Page } from '@playwright/test';
import type { AutomationStatus, GithubCommand, GithubMessage, GithubView } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

// Keep this at the paired RPC boundary. The browser must never visit GitHub to load a review.
async function installReview(page:Page,width:number,conflict=false) {
  await page.setViewportSize({width,height:820});
  await page.context().addInitScript(stale=>{
    const now=Date.parse('2027-01-10T08:00:00Z');
    const status:AutomationStatus={version:3,zone:'America/Los_Angeles',now,can_preview:false,
      starts:[],reviews:[],jobs:[],github:{installed:true,ready:1,total:1}};
    const latest:GithubMessage={project:'mill/oven',kind:'discussion',number:6,at:now-1000,action:'comment',
      author:'baker',title:'Steam in the morning',excerpt:'a'.repeat(180),commentId:13,
      url:'https://github.com/mill/oven/discussions/6#discussioncomment-13'};
    const recent:GithubMessage[]=[{...latest,commentId:12,at:now-2000,author:'jo',excerpt:'Try a later start.',
      url:'https://github.com/mill/oven/discussions/6#discussioncomment-12'},
      {...latest,commentId:11,at:now-3000,excerpt:'Can we delay the timer?',
        url:'https://github.com/mill/oven/discussions/6#discussioncomment-11'}];
    const view:GithubView={installed:true,revision:8,now,ownLogins:[],
      threads:[{...latest,id:'disc-6',state:'needs_reply',ready:true,recent,
        history:[{state:'waiting',at:now-2500,note:'Get an estimate from the workshop'}]}]};
    const commands:GithubCommand[]=[];
    Object.assign(window,{githubCommands:commands,__connectionsFixture:async(method:string,command:GithubCommand)=>{
      if(method==='ai_automation.request.status') return {result:status};
      if(method!=='ai_automation.request.github') return;
      commands.push(command);
      if(command.action==='get') return {result:view};
      if(stale || command.revision!==view.revision) {
        stale=false;
        return {error:{code:'conflict',message:'The conversation changed. Reload to see the latest reply.'}};
      }
      if(command.action==='clear') {view.threads=[];view.ownLogins=[];}
      else if(command.action==='identities') view.ownLogins=command.logins;
      else {
        const old=view.threads[0]!;
        view.threads=[{...latest,id:old.id,recent,...command.change,ready:command.change.state==='needs_reply',
          history:[{...command.change,at:now},...old.history]}];
      }
      status.github={installed:true,total:view.threads.length,ready:view.threads.filter(t=>t.ready).length};
      view.revision++;
      return {result:view};
    }});
  },conflict);
}
async function openReview(page:Page,width:number,conflict=false) {
  await installReview(page,width,conflict);
  await page.goto(HARNESS_URL+'?automation=rules#automation');
  await page.getByRole('button',{name:'Review GitHub conversations'}).first().click();
  const dialog=page.getByRole('dialog',{name:'GitHub Conversations'});
  await dialog.getByRole('button',{name:/Steam in the morning/}).click();
  return dialog;
}
const commands=(page:Page)=>page.evaluate(()=>(window as Window & {githubCommands?:GithubCommand[]}).githubCommands!);

test('Today shows counts only, then opens earlier replies separately from the owner’s decisions',async({page})=>{
  await installReview(page,390);
  await page.goto(HARNESS_URL+'?automation=rules#today');
  const card=page.locator('[data-private-checks]');
  const review=card.getByRole('button',{name:'Review GitHub conversations'});
  await expect(review).toBeVisible();
  await expect(card).toContainText('1 to review');
  await expect(card).not.toContainText(/mill\/oven|Steam in the morning|workshop/);
  expect(await commands(page)).toEqual([]);
  await review.click();
  const dialog=page.getByRole('dialog',{name:'GitHub Conversations'});
  await dialog.getByRole('button',{name:/Steam in the morning/}).click();
  const replies=dialog.locator('details').filter({hasText:'Earlier activity'});
  const decisions=dialog.locator('details').filter({hasText:'Recent decisions'});
  await expect(replies.getByText('Try a later start.')).toBeHidden();
  await replies.locator('summary').click();
  await expect(replies.locator('article p')).toHaveText(['Try a later start.','Can we delay the timer?']);
  await expect(replies.getByRole('link').first()).toHaveAttribute('href',
    'https://github.com/mill/oven/discussions/6#discussioncomment-12');
  await expect(replies).not.toContainText('workshop');
  const privateNote=decisions.getByText('Get an estimate from the workshop');
  await expect(privateNote).toBeHidden();
  await decisions.locator('summary').click();
  await expect(privateNote).toBeVisible();
  await expect(decisions).not.toContainText('Try a later start.');
  await dialog.getByLabel('Next step').selectOption('waiting');
  await dialog.getByLabel(/Follow-up date and time/).fill('2027-07-01T08:30');
  await dialog.getByRole('button',{name:'Save follow-up'}).click();
  await expect(dialog.getByRole('status')).toContainText('saved');
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await expect(review).toHaveCount(0);
  expect(await commands(page)).toEqual([{action:'get'},{action:'change',id:'disc-6',revision:8,
    change:{state:'waiting',due:Date.parse('2027-07-01T15:30:00Z')}}]);
});

for(const width of [390,1280]) test('save private GitHub usernames at '+width+'px without losing an unfinished edit',async({page})=>{
  await installReview(page,width);
  await page.goto(HARNESS_URL+'?automation=rules#automation');
  await page.getByRole('button',{name:'Review GitHub conversations'}).first().click();
  const dialog=page.getByRole('dialog',{name:'GitHub Conversations'});
  await dialog.getByText('Your GitHub accounts').click();
  const names=dialog.getByRole('textbox',{name:'GitHub usernames',exact:true});
  await names.fill('ruth, alex-work\njo');
  page.once('dialog',prompt=>prompt.dismiss());
  await dialog.getByRole('button',{name:/Steam in the morning/}).click();
  await expect(names).toHaveValue('ruth, alex-work\njo');
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await dialog.getByRole('button',{name:'Save usernames'}).click();
  await expect(dialog.getByRole('status')).toContainText('usernames saved');
  await dialog.getByText('Your GitHub accounts').click();
  await expect(names).toHaveValue('ruth\nalex-work\njo');
  expect(await commands(page)).toEqual([{action:'get'},{action:'identities',revision:8,logins:['ruth','alex-work','jo']}]);
});

for(const width of [390,1280]) test('review a repository follow-up at '+width+'px',async({page})=>{
  const dialog=await openReview(page,width);
  const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
  await expect(dialog.getByRole('link',{name:/Open on GitHub/})).toHaveAttribute('href',
    'https://github.com/mill/oven/discussions/6#discussioncomment-13');
  const date=dialog.getByLabel(/Follow-up date and time/);
  const tag=dialog.getByLabel('Exact release tag');
  const next=dialog.getByLabel('Next step');
  await expect(date).toBeHidden();
  await next.selectOption('waiting');
  await date.fill('2027-07-01T08:30');
  await expect(tag).toBeHidden();
  await next.selectOption('promised');
  await dialog.getByLabel('Follow up on').selectOption('tag');
  await expect(date).toBeDisabled();
  await tag.fill('Release-2.4');
  await dialog.getByLabel('Private note').fill('Retest the timer');
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await click('Save follow-up');
  await expect(dialog.getByRole('status')).toContainText('saved');
  await click('All conversations');
  const item=dialog.getByRole('button',{name:/Steam in the morning/});
  await expect(item).toBeFocused();
  await expect(item).toContainText('Release-2.4');
  await click('Close');
  await expect(dialog).toHaveCount(0);
  expect(await commands(page)).toEqual([{action:'get'},{action:'change',revision:8,id:'disc-6',
    change:{state:'promised',tag:'Release-2.4',note:'Retest the timer'}}]);
});

test('a stale edit keeps the note until an explicit reload, then the owner can resolve, reopen and clear',async({page})=>{
  const dialog=await openReview(page,390,true);
  const click=(name:string)=>dialog.getByRole('button',{name,exact:true}).click();
  const note=dialog.getByLabel('Private note');
  await note.fill('Ask about the spare valve');
  await click('Save follow-up');
  await expect(dialog.getByRole('alert')).toBeFocused();
  await expect(note).toHaveValue('Ask about the spare valve');
  page.once('dialog',prompt=>prompt.accept());
  await click('Reload');
  await expect(note).toHaveValue('');
  await click('Resolve in Recued');
  await click('Reopen for reply');
  await expect(note).toBeVisible();
  await click('All conversations');
  page.once('dialog',prompt=>prompt.dismiss());
  await click('Clear saved conversations');
  await expect(dialog.getByRole('button',{name:/Steam in the morning/})).toBeVisible();
  page.once('dialog',prompt=>prompt.accept());
  await click('Clear saved conversations');
  await expect(dialog.getByRole('heading',{name:'No conversations yet'})).toBeVisible();
  expect(await commands(page)).toEqual([{action:'get'},
    {action:'change',revision:8,id:'disc-6',change:{state:'needs_reply',note:'Ask about the spare valve'}},
    {action:'get'},{action:'change',revision:8,id:'disc-6',change:{state:'resolved'}},
    {action:'change',revision:9,id:'disc-6',change:{state:'needs_reply'}},
    {action:'clear',revision:10}]);
});
