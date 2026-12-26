import { expect, test, type Page } from '@playwright/test';
import type { Dish } from '@recued/contracts';
import { FIXED_NOW, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { openMailActions } from './helpers/mail-compose.js';
import { installMailTaskFixture } from './helpers/mail-task-fixture.js';

installFullAppHooks();

const setup = async (page: Page, paired:boolean|'reordered'|'lost'=false) => {
  const savedIds:unknown[]=[];
  const attempts:unknown[]=[];
  const copies:Record<string,unknown>[]=[];
  const recipe_id = 'answer-customer-support-mail';
  const notes = [{ memory_id: 'm1', summary: 'Price list', body: 'A blue mug costs £9.' }];
  const dishes: Dish[] = [];
  const calls: string[] = [];
  let incarnation = 'work-v1';
  let installed = true;
  const faults = { noteReply: false, noteRead: false, startReply: false };
  const noteRequests: unknown[] = [];
  let bookingDays = false;
  await page.context().exposeFunction('__emailSetup', (method: string, args: Record<string, unknown>) => {
    calls.push(method);
    switch (method) {
      case 'ai_automation.playbooks.list':
        if (!paired) return {error:{code:'unknown_method',message:'Older server'}};
        return {result:{copies,...(paired==='lost' && {create_request_ids:true})}};
      case 'ai_automation.playbooks.save':
        savedIds.push(args.id);
        if (paired==='lost') {
          attempts.push(args.request_id);
          if (attempts.length===1) {
            copies.push({...args,id:'committed',revision:'r1',at:FIXED_NOW});
            return {error:{code:'timeout',message:'No response'}};
          }
          return {result:{copies,saved_id:'committed'}};
        }
        copies.unshift({...args,id:'draft1',revision:'r1',at:FIXED_NOW});
        if (paired==='reordered') copies.unshift({...args,id:'another',revision:'different',at:FIXED_NOW+1000});
        return {result:{copies,saved_id:'draft1'}};
      case 'dishes.list': return { result: { dishes, last_runs: {},
        ...(bookingDays && { automation_limits: { booking_days: true } }) } };
      case 'recipe.list': return { result: { recipes: [{
        recipe_id, publisher_id: 'recued-core', version: 1, recipe_hash: 'desk', source: installed ? 'pair-sync' : 'bundled',
        recipe: { recipe_id, version: 1, ttl: 60, variables: {}, output: { render: [] },
          event_triggers: [{ event: 'data.mail.**.created' }],
          metadata: { name: 'Email customer service', author: 'recued-core', description: 'Customer mail',
            ai_automation: { version: 1 }, supported_platforms: [] } },
      }] } };
      case 'collection.mail.list': return { result: { instances: [
        { slug: 'work', account_email: 'shop@example.org', send_capable: true, receive_incarnation: incarnation },
        { slug: 'read-only', send_capable: false, receive_incarnation: 'other' },
        { slug: 'send-only', send_capable: true },
      ] } };
      case 'server.getLLMConfig': return { result: { config: { slot_1: { provider: 'anthropic', model: 'claude-fast', has_key: true } } } };
      case 'ai_automation.template.suggest': return { result: { kind: 'booking', weekdays: true, alert: 'no_reply' } };
      case 'ai_automation.knowledge.read':
        return { result: { note_create_request_ids:true, notes: [], gone: [], lookups: [], others: args.for_setup
          ? notes.map(note => ({ memory_id: note.memory_id, title: note.summary })) : [] } };
      case 'memory.get':
        if (faults.noteRead) {
          faults.noteRead = false;
          return {error:{code:'timeout',message:'Read timed out'}};
        }
        return { result: notes.find(note => note.memory_id === args.memory_id) };
      case 'memory.create':
        if (!args.note_request_id || !noteRequests.includes(args.note_request_id))
          notes.push({ memory_id: 'm2', summary: String(args.summary), body: String(args.body) });
        noteRequests.push(args.note_request_id);
        if (faults.noteReply) {
          faults.noteReply = false;
          return {error:{code:'timeout',message:'Save timed out'}};
        }
        return { result: { memory_id: 'm2', provenance_edges_written: 0 } };
      case 'ai_automation.booking.types': return { result: { app: args.app,
        types: args.for_setup ? [{ id: '42', name: 'Site visit' }] : [] } };
      case 'ai_automation.record_starts.preview': return { result: { automations: [] } };
      case 'dishes.create': {
        if (args.recipe_id !== recipe_id || typeof args.name !== 'string' || !args.name.trim())
          throw new Error('A mail automation needs the selected email recipe and a name.');
        const dish: Dish = { ...args, recipe_id, name:args.name, dish_id: 'dsh_work', publisher_id: 'recued-core', config_overlay: {},
          enabled: true, is_default: true, created_at: FIXED_NOW };
        dishes.push(dish);
        if (faults.startReply) return {error:{code:'timeout',message:'Start timed out'}};
        return { result: { dish } };
      }
      case 'dishes.history': return { result: { runs: [] } };
      default: return undefined;
    }
  });
  await page.context().addInitScript(() => {
    const callback = (window as unknown as { __emailSetup: NonNullable<Window['__connectionsFixture']> }).__emailSetup;
    window.__connectionsFixture = (method, args) => callback(method, args);
  });
  return { dishes, calls, notes, faults, noteRequests, savedIds, attempts, allowDays: (available:boolean) => { bookingDays = available; }, replace: () => { incarnation = 'work-v2'; },
    setInstalled: (present: boolean) => { installed = present; } };
};

test('Automation tries six examples on a phone with no setup reads, then saves a real note and starts only on confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  const f = await setup(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation`);
  await expect(page.getByRole('link', { name: 'Set up one inbox' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Advanced · all inboxes/ })).toBeVisible();
  await page.getByText('Add automation', { exact: true }).first().click();
  await page.getByRole('link', { name: 'Set up email help' }).click();
  const example = page.getByRole('region', { name: 'Example' });
  await expect(example).toBeVisible();
  await example.getByRole('combobox').selectOption({ label: '3 pm' });
  await expect(example).toContainText('we close at 3 pm');
  await example.getByRole('button', { name: 'Refund request' }).click();
  await expect(example).toContainText('Over to you');
  await page.getByRole('button', { name: /Prepare quotes/ }).click();
  await example.getByRole('combobox').selectOption({ label: '£8' });
  await expect(example).toContainText('£24');
  await example.getByRole('button', { name: 'Quantity missing' }).click();
  await expect(example).toContainText('How many');
  await page.getByRole('button', { name: /Offer times/ }).click();
  await example.getByRole('combobox').selectOption({ label: 'No openings' });
  await expect(example).toContainText('Friday is full');
  await example.getByRole('button', { name: 'Special request' }).click();
  await expect(example).toContainText('Over to you');
  expect(f.calls.filter(name => ['ai_automation.knowledge.read', 'ai_automation.booking.types', 'dishes.create', 'memory.create'].includes(name))).toEqual([]);
  await page.getByRole('button', { name: /Draft replies/ }).click();
  await page.getByRole('button', { name: 'Choose what to use' }).click();
  await expect(page.getByLabel('Which inbox?').locator('option')).toHaveCount(2);
  await page.getByLabel('Which inbox?').selectOption('work');
  await expect(page.getByRole('button', { name: 'Review setup' })).toBeDisabled();
  await page.getByLabel('Where should AI').selectOption('slot_1');
  await page.getByRole('button', { name: 'Write a new note' }).click();
  await page.getByLabel('Note title').fill('Hours <shop>');
  await page.getByLabel('Answers you want').fill('Saturday hours are 9 to 4.');
  await page.getByRole('button', { name: 'Save note' }).click();
  await page.getByRole('button', { name: 'Review setup' }).click();
  await expect(page.getByRole('region', { name: 'Setup' })).toContainText('Saturday hours are 9 to 4.');
  await expect(example).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Setup' })).toContainText('shop@example.org');
  expect(f.dishes).toHaveLength(0);
  expect(f.notes).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Start with approvals' }).click();
  await expect(page).toHaveURL(/#automation\/dishes\/dsh_work/);
  expect(f.dishes).toHaveLength(1);
  expect(f.calls).toContain('ai_automation.record_starts.preview');
  expect(f.dishes[0]?.ai_automation).toEqual({ switched_over: true, grid: { preset: 'balanced' }, playbook: 'support',
    model_source_id: 'slot_1', knowledge: { memory_ids: ['m2'] }, inbox: { slug: 'work', receive_incarnation: 'work-v1' } });
});

test('a Chat suggestion opens the guide without sending the draft and a replaced inbox needs a fresh review', async ({ page: chat }) => {
  const f = await setup(chat);
  await chat.goto(`${HARNESS_URL}?email_setup=1#chat`);
  await chat.getByLabel('Message to Recued').fill('Help me move my dentist appointment.');
  await expect(chat.getByRole('link', { name: /Try email automation/ })).toHaveCount(0);
  const draft = 'Help me answer customer emails about my products.';
  await chat.getByLabel('Message to Recued').fill(draft);
  const opened = chat.context().waitForEvent('page');
  await chat.getByRole('link', { name: /Try email automation/ }).click();
  const page = await opened;
  await expect(chat.getByLabel('Message to Recued')).toHaveValue(draft);
  await expect(page.getByRole('button', { name: /Draft replies/ })).toHaveAttribute('aria-pressed', 'true');
  expect(f.calls).not.toContain('chat.send');
  await page.getByRole('button', { name: /Prepare quotes/ }).click();
  await page.getByRole('button', { name: 'Choose what to use' }).click();
  await page.getByLabel('Which inbox?').selectOption('work');
  await page.getByLabel('Where should AI').selectOption('slot_1');
  await page.getByRole('combobox', { name: 'Price note', exact: true }).selectOption('m1');
  await page.getByRole('button', { name: 'Review setup' }).click();
  await expect(page.getByRole('region', { name: 'Setup' })).toContainText('A blue mug costs £9.');
  f.replace();
  await page.getByRole('button', { name: 'Start with approvals' }).click();
  await expect(page.getByRole('alert')).toContainText('connection for “work” changed');
  expect(f.dishes).toHaveLength(0);
  await expect(page.getByLabel('Which inbox?')).toHaveValue('');
  await expect(page.getByRole('button',{name:'Review setup'})).toBeDisabled();
  await page.getByLabel('Which inbox?').selectOption('work');
  await page.getByRole('button', { name: 'Review setup' }).click();
  await page.getByRole('button', { name: 'Start with approvals' }).click();
  await expect(page).toHaveURL(/#automation\/dishes\/dsh_work/);
  expect(f.dishes[0]?.ai_automation).toMatchObject({ playbook: 'sales', knowledge: { memory_ids: ['m1'] },
    inbox: { receive_incarnation: 'work-v2' } });
});

test('Booking reads only the chosen app and stores its event type, then offers the existing automation', async ({ page }) => {
  const f = await setup(page);
  await page.goto(`${HARNESS_URL}?email_setup=1#automation/new/email/booking/work`);
  await page.getByRole('button', { name: 'Choose what to use' }).click();
  await expect(page.getByLabel('Which inbox?')).toHaveValue('work');
  expect(f.calls).not.toContain('ai_automation.booking.types');
  await page.getByLabel('Where should AI').selectOption('slot_1');
  await page.getByLabel('Booking app').selectOption('calcom');
  await expect(page.getByLabel('Appointment type')).toBeFocused();
  await expect(page.getByLabel('Appointment type')).toBeInViewport();
  await page.getByLabel('Appointment type').selectOption('42');
  await page.getByRole('button', { name: 'Review setup' }).click();
  await page.getByRole('button', { name: 'Start with approvals' }).click();
  await expect(page).toHaveURL(/#automation\/dishes\/dsh_work/);
  expect(f.dishes[0]?.ai_automation).toMatchObject({ playbook: 'booking', booking: { app: 'calcom', event_type: '42' } });
  expect(f.dishes[0]?.ai_automation).not.toHaveProperty('knowledge');
  await page.goBack();
  await page.getByRole('button', { name: 'Choose what to use' }).click();
  await expect(page.getByRole('link', { name: /Open Offer times/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review setup' })).toBeDisabled();
});

test('a bundled Reply Desk needs installation and an unfinished note stays put when leaving is declined', async ({ page }) => {
  const f = await setup(page);
  f.setInstalled(false);
  await page.goto(`${HARNESS_URL}?email_setup=1#automation/new/email/support/work`);
  await page.getByRole('button', { name: 'Choose what to use' }).click();
  await expect(page.getByRole('link', { name: 'Open Reply Desk' })).toHaveAttribute('href', '#packs/customer-support-reply-desk');
  await page.getByLabel('Where should AI').selectOption('slot_1');
  await page.getByLabel('Note with answers').selectOption('m1');
  await expect(page.getByRole('button', { name: 'Review setup' })).toBeDisabled();
  f.setInstalled(true);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Review setup' })).toBeEnabled();
  await page.getByRole('button', { name: 'Write a new note' }).click();
  await page.getByLabel('Note title').fill('Shop hours');
  const prompt = page.waitForEvent('dialog');
  const leave = page.getByRole('link', { name: '← Automation' }).click();
  const dialog = await prompt;
  await dialog.dismiss();
  await leave;
  await expect(page.getByLabel('Note title')).toHaveValue('Shop hours');
  page.once('dialog', d => d.dismiss());
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByLabel('Note title')).toHaveValue('Shop hours');
  expect(f.calls).not.toContain('memory.create');
  expect(f.dishes).toEqual([]);
});

test('Mail brings just the inbox name from the selected email', async ({ page }) => {
  const f = await installMailTaskFixture(page);
  try {
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/mail`);
    await page.locator('[data-collection-record="mail-1"]').click();
    await openMailActions(page);
    await page.getByRole('link', { name: 'Help me with emails like this' }).click();
    await expect(page).toHaveURL(/#automation\/new\/email\/support\/work$/);
    await expect(page.getByRole('region', { name: 'Example' })).toContainText('Sam Lee');
    expect(f.writes).toEqual([]);
  } finally { f.dispose(); }
});

const templateButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const step = (page: Page, name: string) => page.locator('.af-node').filter({ hasText: name });

test('a custom booking week requires support at review and again before starting', async ({page}) => {
  const f = await setup(page,true);
  await page.setViewportSize({width:360,height:740});
  await page.goto(`${HARNESS_URL}?automation=rules&server_profiles=multiple#automation`);
  await page.getByText('Add automation',{exact:true}).first().click();
  await page.getByRole('link',{name:'Start from a template'}).click();
  await page.getByRole('button',{name:/Offer appointments.*Preview flow/}).click();
  await templateButton(page,'Use this template').first().click();
  await step(page,'A new email arrives').click();
  await page.getByRole('combobox',{name:'Inbox',exact:true}).selectOption('work');
  await step(page,'Check the message').click();
  await page.getByLabel('Where the AI runs').selectOption('slot_1');
  await page.getByLabel('Booking app').selectOption('calcom');
  await page.getByLabel('Appointment type').selectOption('42');
  await step(page,'Find and offer free times').click();
  await page.getByLabel(/Only Monday/).check();
  await page.getByRole('checkbox',{name:'Friday',exact:true}).uncheck();
  await page.getByLabel(/Start from noon/).check();
  await templateButton(page,'Review and start').click();
  const manual = page.getByText(/This server cannot limit bookings to those days/).first();
  await expect(manual).toBeVisible();
  await expect(templateButton(page,'Start with approvals')).toHaveCount(0);
  f.allowDays(true);
  await templateButton(page,'Review and start').click();
  await expect(page.getByText(/Site visit.*Monday, Tuesday, Wednesday, Thursday/)).toBeVisible();
  f.allowDays(false);
  await templateButton(page,'Start with approvals').click();
  await expect(manual).toBeVisible();
  expect(f.calls).not.toContain('dishes.create');
});

test('a visual template stays a draft through edits, examples and resets, then starts the reviewed booking desk', async ({ page }) => {
  const f = await setup(page,true);
  await page.goto(`${HARNESS_URL}?automation=rules&server_profiles=multiple#automation`);
  await page.getByText('Add automation', { exact: true }).first().click();
  await page.getByRole('link', { name: 'Start from a template' }).click();
  await page.getByRole('button', { name: /Offer appointments.*Preview flow/ }).click();
  await expect(page.getByText('Template preview')).toBeVisible();
  await templateButton(page,'Use this template').first().click();
  await page.getByRole('combobox', { name:'Inbox', exact:true }).selectOption('work');
  await step(page,'Check the message').click();
  await page.getByLabel('Where the AI runs').selectOption('slot_1');
  await page.getByLabel('Booking app').selectOption('calcom');
  await page.getByLabel('Appointment type').selectOption('42');
  await step(page,'Find and offer free times').click();
  await page.getByLabel(/Only Monday/).check();
  await templateButton(page,'Reset this step').click();
  await expect(page.getByLabel(/Only Monday/)).not.toBeChecked();
  await page.getByLabel(/Only Monday/).check();
  await page.getByLabel('Draft two other times if a slot is taken').check();
  await templateButton(page,'Try it').click();
  await page.getByLabel('Assume this happens').selectOption('weekend');
  await templateButton(page,'Show example path').click();
  await expect(page.getByText(/Only weekdays are offered/)).toBeVisible();
  await expect(step(page,'Prepare a reply')).not.toHaveAttribute('data-example-path','');
  await templateButton(page,'Clear example').click();
  await templateButton(page,'Try it').click();
  await page.getByLabel('Assume this happens').selectOption('unavailable');
  await templateButton(page,'Show example path').click();
  await expect(page.getByText(/If two other times are free on the same day/)).toBeVisible();
  await templateButton(page,'Clear example').click();
  await step(page,'Review before acting').click();
  await page.getByLabel('Always ask for a first booking').check();
  await page.getByLabel('Approval preset').selectOption('cautious');
  await step(page,'Add a step').click();
  await page.getByRole('checkbox', {name:'Before the appointment'}).check();
  await page.getByLabel('Minutes before').fill('120');
  await page.locator('.pt-more summary').click();
  await templateButton(page,'Show my changes').click();
  await expect(page.getByText(/Follow-up steps · None/)).toContainText('2 hours before the appointment');
  await templateButton(page,'Save draft').click();
  await expect(page.getByRole('status').filter({hasText:'Draft saved'})).toBeVisible();
  expect(f.dishes).toEqual([]);
  expect(f.calls).not.toContain('ai_automation.template.suggest');
  expect(f.calls).toContain('ai_automation.playbooks.save');
  await page.evaluate(()=>{for(const key of Object.keys(localStorage)) if (key.startsWith('recued.playbooks.')) localStorage.removeItem(key);});
  await page.reload();
  await page.getByRole('button',{name:/^Resume draft · Offer appointments/}).click();
  await templateButton(page,'Review and start').click();
  await expect(page.getByText(/Site visit.*Weekdays only/)).toBeVisible();
  expect(f.dishes).toEqual([]);
  await templateButton(page,'Start with approvals').click();
  await expect(page).toHaveURL(/#automation\/flow\/dishes\/dsh_work/);
  expect(f.dishes).toHaveLength(1);
  expect(f.dishes[0]?.ai_automation).toMatchObject({ playbook:'booking', model_source_id:'slot_1', grid:{preset:'cautious'},
    booking:{app:'calcom',event_type:'42',weekdays_only:true,ask_first_booking:true,prepare_alternatives:true},case_alerts:[{on:'before_booking',minutes:120}] });
  expect(f.dishes[0]?.ai_automation?.auto).toBeUndefined();
  expect(f.calls).toContain('ai_automation.record_starts.preview');
});

test('a personal template on a phone forgets the source, notes and model and detects a replaced inbox', async ({ page }) => {
  const f = await setup(page);
  await page.setViewportSize({ width: 360, height: 790 });
  await page.goto(`${HARNESS_URL}?email_setup=1&server_profiles=multiple#automation/new/templates`);
  await page.getByRole('button', { name: /Draft replies.*Preview flow/ }).click();
  await templateButton(page,'Use this template').first().click();
  await step(page,'A new email arrives').click();
  await page.getByRole('combobox', { name:'Inbox', exact:true }).selectOption('work');
  await step(page,'Check the message').click();
  await page.getByLabel('Where the AI runs').selectOption('slot_1');
  await page.getByLabel('Shared note').selectOption('m1');
  await page.locator('.pt-more summary').click();
  await templateButton(page,'Save as my template').click();
  await page.getByLabel('Template name').fill('Another shop');
  await templateButton(page,'Save template').click();
  await expect(page.getByText(/Template saved in this browser/)).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:/^Use this template · Another shop/}).click();
  await expect(page.getByRole('heading', { name: 'Another shop' })).toBeVisible();
  await step(page,'A new email arrives').click();
  await expect(page.getByRole('combobox', { name:'Inbox', exact:true })).toHaveValue('');
  await page.getByRole('combobox', { name:'Inbox', exact:true }).selectOption('work');
  await step(page,'Check the message').click();
  await expect(page.getByLabel('Where the AI runs')).toHaveValue('');
  await expect(page.getByLabel('Shared note')).toHaveValue('');
  await page.getByLabel('Where the AI runs').selectOption('slot_1');
  await page.getByLabel('Shared note').selectOption('m1');
  await templateButton(page,'Review and start').click();
  await expect(page.getByText('A blue mug costs £9.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  f.replace();
  await templateButton(page,'Start with approvals').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Choose a connected inbox' })).toBeVisible();
  expect(f.dishes).toEqual([]);
});

test('asking AI for a playbook uses the chosen model only on request and leaves the result unconnected',async ({page}) => {
  const f = await setup(page);
  await page.goto(`${HARNESS_URL}?email_setup=1#automation/new/templates/describe`);
  await page.getByLabel('Describe your automation').fill('Offer weekday appointments and alert me if nobody replies.');
  await page.getByLabel('Ask this AI').selectOption('slot_1');
  expect(f.calls).not.toContain('ai_automation.template.suggest');
  await templateButton(page,'Suggest a template').click();
  await expect(page.getByRole('heading',{name:'Offer appointments'})).toBeVisible();
  await expect(step(page,'Find and offer free times')).toContainText('Monday to Friday only');
  await expect(step(page,'Check the message')).toContainText('Choose an AI model');
  expect(f.calls.filter(c => c === 'ai_automation.template.suggest')).toHaveLength(1);
  expect(f.dishes).toEqual([]);
});

test('saving a draft twice keeps the returned draft identity if another copy sorts first',async({page})=>{
  const f=await setup(page,'reordered');
  await page.goto(`${HARNESS_URL}?automation=rules#automation/new/templates`);
  await page.getByRole('button',{name:/Offer appointments.*Preview flow/}).click();
  await templateButton(page,'Use this template').first().click();
  const name=page.getByLabel('Automation name');
  await name.fill('Desk for the afternoon');
  await templateButton(page,'Save draft').click();
  await expect(page.getByText(/Draft saved on the paired server/)).toBeVisible();
  await name.fill('Only afternoon visits');
  await templateButton(page,'Save draft').click();
  await expect.poll(()=>f.savedIds.length).toBe(2);
  expect(f.savedIds).toEqual([undefined,'draft1']);
  expect(f.dishes).toEqual([]);
});

test('changing starting points keeps an unsent request and returns to the selected search result', async ({page}) => {
  const fixture = await setup(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/new/templates`);
  const filter = page.getByRole('searchbox',{name:/Search drafts/});
  await filter.fill('appointments offer');
  const booking = page.getByRole('button',{name:/Offer appointments.*Preview flow/});
  await booking.press('Enter');
  await expect(page.getByRole('heading',{name:'Offer appointments'})).toBeFocused();
  await templateButton(page,'All templates').click();
  await expect(booking).toBeFocused();
  await expect(filter).toHaveValue('appointments offer');
  await templateButton(page,'Describe what you want').click();
  await page.getByLabel('Describe your automation').fill('Only offer afternoon visits.');
  await page.getByLabel('Ask this AI').selectOption('slot_1');
  await templateButton(page,'Build from scratch').click();
  await templateButton(page,'Describe what you want').click();
  await expect(page.getByLabel('Describe your automation')).toHaveValue('Only offer afternoon visits.');
  await expect(page.getByLabel('Ask this AI')).toHaveValue('slot_1');
  expect(fixture.calls).not.toContain('ai_automation.template.suggest');
});

test('an older tab cannot overwrite or delete newer browser approval choices',async({page}) => {
  const fixture = await setup(page);
  await page.setViewportSize({width:390,height:680});
  await page.goto(`${HARNESS_URL}?automation=rules&server_profiles=multiple#automation/new/templates`);
  await page.getByRole('button',{name:/Offer appointments.*Preview flow/}).click();
  await templateButton(page,'Use this template').click();
  await templateButton(page,'Choose a connected inbox.').click();
  await expect(page.getByRole('combobox',{name:'Inbox',exact:true})).toBeFocused();
  await page.getByLabel('Automation name').fill('Harbor');
  await templateButton(page,'Save draft').click();
  await expect(page.getByText(/Draft saved in this browser/)).toBeVisible();
  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    await other.getByRole('button',{name:/^Resume draft · Harbor/}).click();
    await step(other,'Review before acting').click();
    await other.getByLabel('Always ask for a first booking').check();
    await templateButton(other,'Save draft').click();
    await expect(other.getByText(/Draft saved in this browser/)).toBeVisible();
    await page.getByLabel('Automation name').fill('Outdated name');
    await templateButton(page,'Save draft').click();
    await expect(page.getByRole('alert')).toContainText('Saved copy changed');
    await expect(page.getByLabel('Automation name')).toHaveValue('Outdated name');
    page.once('dialog',dialog=>dialog.accept());
    await templateButton(page,'Open latest').click();
    await step(page,'Review before acting').click();
    await expect(page.getByLabel('Always ask for a first booking')).toBeChecked();
    await templateButton(page,'All templates').click();
    await step(other,'A new email arrives').click();
    await other.getByLabel('Automation name').fill('Harbor visits');
    await templateButton(other,'Save draft').click();
    await expect(other.getByText(/Draft saved in this browser/)).toBeVisible();
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:/^Delete Harbor ·/}).click();
    await expect(page.getByRole('alert')).toContainText('changed or was removed');
    await expect(page.getByRole('button',{name:/^Resume draft · Harbor visits/})).toBeFocused();
    expect(fixture.calls).not.toContain('ai_automation.playbooks.save');
  } finally { await other.close(); }
});

test('after a lost create reply, checking the shelf is read only and a retry retains the request identity',async({page})=>{
  const fixture = await setup(page,'lost');
  await page.goto(`${HARNESS_URL}?automation=rules#automation/new/templates`);
  await page.getByRole('button',{name:/Offer appointments.*Preview flow/}).click();
  await templateButton(page,'Use this template').click();
  await templateButton(page,'Save draft').click();
  await expect(page.getByRole('alert')).toContainText('Save unconfirmed');
  await expect(templateButton(page,'Save draft')).toHaveCount(0);
  await templateButton(page,'Check saved copies').click();
  await expect(page.getByRole('alert')).toContainText('Paired server');
  expect(fixture.attempts).toEqual([expect.any(String)]);
  await templateButton(page,'Retry save').click();
  await expect(page.getByText(/Draft saved on the paired server/)).toBeVisible();
  expect(fixture.attempts).toEqual([fixture.attempts[0],fixture.attempts[0]]);
  expect(fixture.dishes).toEqual([]);
});

test('the inbox guide checks an uncertain note save and keeps each job’s own choice', async ({page}) => {
  const fixture = await setup(page);
  await page.setViewportSize({width:390,height:620});
  await page.goto(`${HARNESS_URL}?email_setup=1#automation/new/email/support`);
  const press = (name:string) => page.getByRole('button',{name,exact:true}).click();
  await expect(page.getByRole('button',{name:'Use my inbox'})).toBeInViewport();
  await press('Use my inbox');
  await press('Choose an inbox');
  await expect(page.getByLabel('Which inbox?')).toBeFocused();
  await page.getByLabel('Which inbox?').selectOption('work');
  await page.getByLabel('Where should AI').selectOption('slot_1');
  await press('Write a new note');
  await page.getByLabel('Note title').fill('Price list');
  await page.getByLabel('Answers you want').fill('Harbor store closes at 4 pm.');
  fixture.faults.noteReply = true;
  await press('Save note');
  await expect(page.getByRole('heading',{name:'Save unconfirmed'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Save note',exact:true})).toHaveCount(0);
  await press('Check saved notes');
  await expect(page.getByLabel('Notes with this title')).toBeVisible();
  expect(fixture.noteRequests).toHaveLength(1);
  await press('Retry save');
  await expect(page.getByLabel('Note with answers')).toHaveValue('m2');
  expect(fixture.noteRequests[0]).toBeTruthy();
  expect(fixture.noteRequests).toEqual([fixture.noteRequests[0],fixture.noteRequests[0]]);
  expect(fixture.notes).toHaveLength(2);
  await page.getByRole('button',{name:/Prepare quotes/}).click();
  await expect(page).toHaveURL(/#automation\/new\/email\/sales$/);
  await expect(page.getByLabel('Price note')).toHaveValue('');
  await page.getByLabel('Price note').selectOption('m1');
  await expect(page.getByText('A blue mug costs £9.')).toBeVisible();
  await page.getByRole('button',{name:/Draft replies/}).click();
  await expect(page.getByLabel('Note with answers')).toHaveValue('m2');
  await expect(page.getByText('Harbor store closes at 4 pm.')).toBeVisible();
  expect(fixture.dishes).toEqual([]);
});

test('the inbox guide distinguishes a failed check from an unconfirmed start', async ({page}) => {
  const f = await setup(page);
  await page.goto(`${HARNESS_URL}?email_setup=1#automation/new/email/support/work`);
  const press = (name:string) => page.getByRole('button',{name}).click();
  await press('Use my inbox');
  await page.getByLabel('Where should AI').selectOption('slot_1');
  await page.getByLabel('Note with answers').selectOption('m1');
  await press('Review setup');
  f.faults.noteRead = true;
  await press('Start with approvals');
  await expect(page.getByRole('alert')).toContainText('Nothing started');
  expect(f.calls).not.toContain('dishes.create');
  await page.getByRole('button',{name:'Read the note again'}).click();
  await press('Review setup');
  f.faults.startReply = true;
  await press('Start with approvals');
  await expect(page.getByRole('heading',{name:'Start unconfirmed'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Start with approvals'})).toHaveCount(0);
  await press('Check Automation');
  await expect(page.getByRole('link',{name:'Open Draft replies · work'})).toHaveAttribute('href','#automation/dishes/dsh_work');
  await expect(page.getByRole('button',{name:'Review setup'})).toBeDisabled();
  expect(f.calls.filter(method=>method==='dishes.create')).toHaveLength(1);
});
