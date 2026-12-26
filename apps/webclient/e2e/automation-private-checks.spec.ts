// Built-in checks run in the public tree. Keep tests that read Marketplace packs
// in automation-private-checks-shipped.spec.ts so these checks can ship on their own.
import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { createMailFollowUpFixture } from '../../../backend/server/src/__tests__/fixtures/mail-follow-up-fixture.js';
import { createAutomationRequests } from '../../../backend/server/src/ai-automation/automation-requests.js';
import { makeAutomationRequestHandlers } from '../../../backend/server/src/ai-automation/request-rpc-handler.js';
import type { WsClient } from '../../../backend/server/src/ws-server.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('a phone reviews three tasks, runs once and reports only those tasks in Today', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    const source_id = 'recued.task';
    let at = Date.parse('2026-12-15T10:00-08:00');
    work.registerSource({ id: source_id, top_tier_kind: 'task', source_kind: 'builtin',
      write_capable: true, source_label: 'Recued', registered_at: at });
    const tasks = ['Send the quote', 'Order samples', 'Book the room'].map(title =>
      work.writeTask({ source_id, title }, at));
    work.registerSource({id:'recued.project', top_tier_kind:'project', source_kind:'builtin',
      write_capable:true, source_label:'Recued', registered_at:at});
    const project = work.writeProject({title:'Kitchen',source_id:'recued.project'},at);
    const key = randomBytes(32);
    const service = createAutomationRequests({ monitors:{work,allowed:kind=>kind==='project'}, db, work, workspace: 'test', key: () => key, owner: () => {},
      now: () => at, allow: () => true, mayRead: () => true, zone: () => 'America/Los_Angeles' });
    const handlers = makeAutomationRequestHandlers(service)!.handlers;
    const owner: WsClient = { ws:null, realm:'test', instance_id:'phone', client_kind:'webclient',
      display_name:'Owner', connected_at:at, client_token_id:'paired-phone' };
    await page.context().exposeFunction('__taskCheck', async (method: string, args: Record<string, unknown>) => {
      if (method === 'work_entity.list' && args?.kind === 'project') return {result:{entities:[{...project,_kind:'project'}],total:1}};
      if (method === 'work_entity.list' && args?.kind === 'task') {
        const entities = work.listTasks({ source_id }).map(t => ({ ...t, _kind: 'task' }));
        return { result: { entities, total: entities.length } };
      }
      if (!Object.hasOwn(handlers, method)) return undefined;
      return { result: await handlers[method as keyof typeof handlers](args as never, owner) };
    });
    await page.context().addInitScript(() => {
      window.__connectionsFixture = (window as unknown as { __taskCheck: NonNullable<Window['__connectionsFixture']> }).__taskCheck;
    });
    await page.goto(`${HARNESS_URL}?automation=rules#automation`);
    await page.getByRole('button', { name: 'Check tasks for me' }).click();
    const dialog = page.getByRole('dialog');
    for (const task of tasks) await dialog.getByLabel(task.title).check();
    await dialog.getByLabel('Date', { exact: true }).fill('2026-12-18');
    await dialog.getByRole('button', { name: 'Review check' }).click();
    await expect(dialog.getByText('Just these 3 tasks')).toBeVisible();
    await expect(dialog).toContainText('America/Los_Angeles');
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const before = service.status().reviews[0]!;
    for (const [locale,confirm] of [['zh-Hant','只檢查一次'],['ja','一度だけ確認'],['es','Comprobar una vez']] as const) {
      await dialog.locator('[name=language]').selectOption(locale);
      await expect(dialog.getByRole('button',{name:confirm})).toBeVisible();
      await expect(dialog).toContainText('America/Los_Angeles');
      for (const task of tasks) await expect(dialog).toContainText(task.title);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(service.status().reviews[0]).toEqual(before);
    }
    expect(service.status().jobs).toEqual([]);
    await dialog.getByRole('button', { name: 'Comprobar una vez' }).click();
    await expect(dialog.getByText('Task check saved')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    const checkAt = Date.parse('2026-12-18T09:00-08:00');
    expect(service.status().jobs[0]?.next_at).toBe(checkAt);
    at = checkAt;
    work.writeTask({ ...tasks[0]!, done: true }, at);
    work.deleteTask(tasks[2]!.id, { tombstone: true, now: at });
    work.writeTask({ source_id, title: 'A new task' }, at);
    service.tick(() => false);
    await page.goto(`${HARNESS_URL}?automation=rules#today`);
    const result = page.locator('[data-private-checks]');
    await expect(result).toContainText('Needs you');
    await expect(result).toContainText('Send the quote · Done');
    await expect(result).toContainText('Order samples · Open');
    await expect(result).toContainText('Unverified');
    await expect(result).not.toContainText('A new task');
    await result.getByRole('button', { name: 'View flow' }).click();
    await expect(dialog).toContainText('Finished');
    await expect(dialog.getByRole('button', { name: 'Resume' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(result.getByRole('button', { name: 'View flow' })).toBeFocused();
    await page.goto(`${HARNESS_URL}?automation=rules#automation`);
    await page.getByText('More private checks').click();
    await page.getByRole('button',{name:'New overdue project tasks'}).click();
    await expect(dialog.locator('select[name=project]')).toContainText('Kitchen');
    await dialog.getByRole('combobox',{name:'Project',exact:true}).selectOption(project.id);
    await dialog.getByRole('button',{name:'Review',exact:true}).click();
    await expect(dialog).toContainText('Leave out 0 already overdue');
    await dialog.getByRole('button',{name:'Start private check'}).click();
    await expect(dialog.getByRole('button',{name:'Pause'})).toBeVisible();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole('button',{name:'Stop',exact:true}).click();
    await expect(dialog).toHaveCount(0);
  } finally { db.close(); }
});

test('a phone can choose a saved watch for a commitments report without changing the watch',async ({page})=>{
  await page.setViewportSize({width:360,height:740});
  const mail = createMailFollowUpFixture();
  const db = new Database(':memory:');
  try {
    const watch = await mail.service.start(mail.request(),'owner');
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    let at = Date.parse('2026-12-15T10:00-08:00');
    work.registerSource({id:'recued.commitment',top_tier_kind:'commitment',source_kind:'builtin',
      source_label:'Recued',registered_at:at,write_capable:true});
    work.writeCommitment({source_id:'recued.commitment',statement:'Bring samples',direction:'outbound',derivation:'user_declared'},at);
    const key = randomBytes(32);
    const service = createAutomationRequests({monitors:{work,allowed:k=>k==='commitments',
      replies:{allowed:()=>true,read:mail.service.reportWatch}},db,work,workspace:'test',key:()=>key,owner:()=>{},
      now:()=>at,allow:()=>true,mayRead:()=>true,zone:()=> 'America/Los_Angeles'});
    const handlers = makeAutomationRequestHandlers(service)!.handlers;
    const owner: WsClient = {ws:null,realm:'test',instance_id:'phone',client_kind:'webclient',
      display_name:'Owner',connected_at:at,client_token_id:'paired-phone'};
    // A slower Overview read can redraw the page after the owner has
    // opened the list. Hold its response until that point.
    let finishOverview!:()=>void;
    const overview=new Promise<void>(resolve=>{finishOverview=resolve;});
    await page.context().exposeFunction('__report',async (method:string,args:Record<string,unknown>)=>{
      if (method==='execution.workflows.stalled') {
        await overview;
        return {error:{code:'unavailable',message:'The workflow list is delayed.'}};
      }
      if (method==='mail.follow_up.list') return {result:await mail.service.list(args)};
      if (Object.hasOwn(handlers,method)) return {result:await handlers[method as keyof typeof handlers](args as never,owner)};
    });
    await page.context().addInitScript(()=>{
      window.__connectionsFixture = (window as unknown as {__report:NonNullable<Window['__connectionsFixture']>}).__report;
    });
    await page.goto(`${HARNESS_URL}?automation=rules#automation`);
    await page.getByText('More private checks').click();
    const commitments=page.getByRole('button',{name:'My open commitments'});
    await expect(commitments).toBeVisible();
    finishOverview();
    await expect(page.getByRole('alert').filter({hasText:'The workflow list is delayed.'})).toBeVisible();
    await expect(commitments).toBeVisible();
    await commitments.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Include reply watches (optional)').click();
    const pick = dialog.getByRole('checkbox',{name:/work · Renewal/});
    await expect(pick).not.toBeChecked();
    await pick.focus();
    await page.keyboard.press('Space');
    await expect(pick).toBeChecked();
    await dialog.getByRole('button',{name:'Review',exact:true}).click();
    await expect(dialog).toContainText('work · Renewal');
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await dialog.getByRole('button',{name:'Start private check'}).click();
    await expect(dialog.getByRole('button',{name:'Pause'})).toBeVisible();
    at = Date.parse('2026-12-16T09:00-08:00');
    service.tick(()=>false);
    await page.goto(`${HARNESS_URL}?automation=rules#today`);
    const results = page.locator('[data-private-checks]');
    await expect(results).toContainText('I promised · Bring samples');
    await expect(results).toContainText('Waiting for a reply');
    expect((await mail.store.get(watch.id))?.watch).toEqual(watch);
    expect(mail.draftCount()).toBe(0);
  } finally { db.close();mail.dispose(); }
});

test('a server without private checks offers no activation or broad prompt fallback', async ({ page }) => {
  await page.context().addInitScript(() => {
    window.__connectionsFixture = async method => method === 'ai_automation.request.status'
      ? { error: { code: 'unknown_method', message: 'No private checks' } } : undefined;
  });
  await page.goto(`${HARNESS_URL}?automation=rules#automation`);
  await expect(page.getByText('Private task checks unavailable')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check tasks for me' })).toHaveCount(0);
});
