import { expect, test, type Page } from '@playwright/test';
import { FIXED_NOW, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const now = FIXED_NOW;
const desk = 'answer-customer-support-mail';
const fixture = async (page: Page, legacy = false, booking = false, attention: boolean|'asks'|'paged' = false, paired=false) => {
  let rule: {id:string;rule:unknown;base:string}|undefined;
  const decided=new Set<string>();
  const failures=new Set<string>();
  let stale=false;
  let answered=false;
  let kept = false;
  const overrides = new Map<string, (args: Record<string, unknown>) => unknown>();
  const calls: string[] = [];
  const writes: Array<{ method: string; args: Record<string, unknown> }> = [];
  let hasCase = false;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const recipes = [
    { recipe_id: desk, metadata: { name: 'Customer support', ai_automation: { version: 1 } },
      event_triggers: [{ event: 'data.mail.**.created' }], steps: [{ id: 'hand', op: 'core.mail.hand-to-ai-automation' }] },
    { recipe_id: 'record-order', metadata: { name: 'Record order' }, steps: [
      { id: 'read_order', op: 'shop.order.get', args: { key: 'private input' } },
      { id: 'create_invoice', op: 'books.invoice.create', skip_when: { field: 'already_paid', operator: 'equal', value: true } },
    ] },
    { recipe_id: 'send-receipt', metadata: { name: 'Send receipt' }, steps: [{ id: 'send', op: 'mail.send' }] },
  ].map(recipe => ({ ...recipe, prefetch_steps: [], version: 1, ttl: 60, variables: {}, output: { render: [] } }));
  const dishes = recipes.map(({ recipe_id }, i) => ({
    recipe_id, publisher_id: 'recued-core', config_overlay: {}, enabled: true, created_at: now, is_default: true,
    dish_id: ['dsh_mail', 'dsh_order', 'dsh_receipt'][i], name: ['Shop inbox', 'New orders', 'Customer receipts'][i],
    ...(i === 0 && { ai_automation: { switched_over: true, model_source_id: 'slot_1', playbook: 'support',
      knowledge: { memory_ids: ['hours'] }, grid: { preset: 'balanced' }, inbox: { slug: 'shop', receive_incarnation: 'mail-1' } } }),
  }));
  if (booking) Object.assign(dishes[0]!.ai_automation!,{ playbook:'booking',booking:{app:'calcom',event_type:'42'} });
  const triggers = dishes.map(({ recipe_id, dish_id }, i) => ({
    recipe_id, dish_id, trigger_id: `tr_${i}`, origin: 'recipe', publisher_id: 'recued-core', enabled: true, created_at: now,
    last_fired_at: null, last_error: null, pattern: ['data.mail.shop.message.created', 'data.orders.*.order.created', 'run.record-order.*.completed'][i],
  }));
  const entries = recipes.map(recipe => ({ recipe_id: recipe.recipe_id, publisher_id: 'recued-core', version: 1,
    recipe_hash: recipe.recipe_id, source: 'pair-sync', recipe }));
  const prompt = { schedule_id: 'daily', session_id: 'chat_1', title: 'Daily update', prompt: 'Review the tasks due today.',
    mode: 'recurring', time_zone: 'UTC', cron_expression: '0 9 * * *', enabled: true, revision: 1, created_at: now,
    last_run_at: now, last_turn_id: 'turn1', last_status: null, next_run_at: now + 86400000 };
  await page.context().exposeFunction('__flowFixture', async (method: string, args: Record<string, unknown>) => {
    calls.push(method);
    if (failures.delete(method)) return {error:{code:'unavailable',message:'The connection was interrupted.'}};
    if (['dishes.update', 'dishes.create', 'recipe.save', 'triggers.create', 'triggers.update', 'chat.schedule.update', 'ai_automation.case.take_over', 'ai_automation.case.hand_back'].includes(method)) {
      writes.push({ method, args });
    }
    const override = overrides.get(method);
    if (override) return { result: override(args) };
    switch (method) {
      case 'automation.rehearsal.get': return { result: {
        target: args.target, label: 'Orders rule', supported: true, recipe_id: 'record-order', dish_id: 'dsh_order',
        time_zone: 'UTC', interval_ms: null, current: { kind: 'trigger', enabled: true, pattern: triggers[1]!.pattern,
          filter: null, fields: null, watch_interval_ms: null }, revision: 0, live_digest: 'before',
        draft: null, drafts: [], qualification: null, history: [],
      } };
      case 'recipe.save': {
        const recipe = args.recipe as { recipe_id: string };
        return { result: { saved: true, recipe_id: recipe.recipe_id, name: 'Follow-up reminder', version: 1 } };
      }
      case 'dishes.create': {
        const saved = { ...dishes[1]!, ...args, dish_id: 'dsh_follow' };
        dishes.push(saved);
        return { result: { dish: saved } };
      }
      case 'ai_automation.record_starts.preview': return { result: { automations: [] } };
      case 'ai_automation.knowledge.read': return { result: {
        notes: [{ memory_id: 'hours', title: 'Shop opening hours' }], gone: [],
        others: [{ memory_id: 'returns', title: 'Returns policy' }], lookups: [],
      } };
      case 'ai_automation.rehearsal.presets': return { result: { read: 10, total: 8, more: false,
        on_its_own: { balanced: 4, cautious: 1, hands_off: 6 } } };
      case 'dishes.update': {
        const row = dishes.find(item => item.dish_id === args.dish_id);
        if (row) Object.assign(row, { ai_automation: args.ai_automation });
        return { result: { dish: row } };
      }
      case 'ai_automation.case.take_over':
        hasCase = true;
        return { result: { withdrawn: 1, drafts: 1, dropped: 0 } };
      case 'ai_automation.case.hand_back':
        hasCase = false;
        return { result: { working_newest: true } };
      case 'triggers.create': {
        const { on, where, after_dish_id, ...rest } = args as { on?: string; where?: object; after_dish_id?: string };
        const row = { ...triggers[2]!, ...rest, trigger_id: 'new', origin: 'user', ...(on && { pattern: `data.${on}.thing.*`, after_dish_ids: [after_dish_id],
          ...(where && { filter: Object.fromEntries(Object.entries(where).map(([name, value]) => ['record.' + name, value])) }) }) };
        triggers.push(row);
        return { result: { trigger: row } };
      }
      case 'triggers.update': {
        const row = triggers.find(item => item.trigger_id === args.trigger_id)!;
        return { result: { trigger: Object.assign(row, args) } };
      }
      case 'mail_fact.type.list': return { result: { types: ['order', 'visit'].map(what => ({
        id: `custom_${what}_answer`, name: `Answer to the ${what}`, description: `Whether the ${what} is approved.`, states: [], notices: [], identity: [['number']],
        variables: [{ name: 'number', kind: 'id', required: true }, { name: 'approved', kind: 'boolean', required: true }] })) } };
      case 'mail_fact.template.list': return { result: { templates: [{ template_id: 'mtpl_1', name: 'Order answers', type: 'custom_order_answer', active: true }] } };
      case 'chat.schedule.update': {
        Object.assign(prompt, { prompt: args.prompt, revision: prompt.revision + 1 });
        return { result: prompt };
      }
      case 'dishes.list': return { result: { dishes, last_runs: {}, automation_limits: { booking_days: true, draft_only: true, email_steps: true } } };
      case 'recipe.list': return { result: { recipes: entries } };
      case 'recipe.get': return { result: { recipe: entries.find(row => row.recipe_id === args.recipe_id) } };
      case 'schedules.list': return { result: { schedules: [] } };
      case 'triggers.list': return { result: { triggers } };
      case 'auto_run.list': return { result: { entries: [] } };
      case 'ai_automation.what_it_does': return { result: { automation_id: 'dsh_mail', name: 'Shop inbox', sections: [
        { key: 'reads', title: 'What it reads', lines: [{ key: 'source', text: 'New messages in shop@example.org.' },
          { key: 'knowledge', text: 'Shop opening hours' }] },
        { key: 'always_asks', title: 'Always asks', lines: [{ key: 'lead', text: 'A discount needs your approval.' }] },
      ] } };
      case 'notification.pending_asks':
        if (attention!=='asks') return;
        return {result:{asks:[
          {ask_id:'a1',title:'Send a payment reminder for invoice 128?',text:'Amount due $40',options:[{id:'yes',label:'Send it'}]},
          {ask_id:'a2',text:'Approve?',options:[{id:'approve',label:'Approve'}],chat_plan:{session_id:'s2',plan_id:'p2',changeable:true},
            ai_automation:{case_id:'c2'},details:[{label:'Reply',value:'Hello!\\nWe open at 9.'},{label:'To',value:'sam@example.org'}]},
        ]}};
      case 'chat.plans.pending.list':
        if (attention!=='asks') return;
        return {result:{plans:[{payload_available:true,plan:{plan_id:'p2',session_id:'s2',tool:'case.reply',status:'proposed',
          editable_args:['body'],args_hash:stale?'new':'old',args:{body:'Hello!\\nWe open at 9.',to:'sam@example.org'}}}]}};
      case 'chat.plan.approve':
      case 'notification.submitAnswer':
        if (attention!=='asks') return;
        writes.push({method,args});
        decided.add(method==='chat.plan.approve'?'c2':'c1');
        return {result:{ok:true,plan:{status:'approved'}}};
      case 'ai_automation.cases.attention': {
        if (attention==='paged') {
          const list=Array.from({length:28},(_,i)=>({case_id:'row'+i,name:'Person '+(i+1),automation_id:'dsh_mail',
            automation_name:'Shop',since:now-50000+i,updated_at:now,playbook:'support',pending:false,reason:'The case is with you'}));
          const cases=args.cursor?list.slice(25):list.slice(0,25);
          return {result:{cases,total:list.length,...(!args.cursor && {next_cursor:{since:list[24]!.since,case_id:'row24'}})}};
        }
        if (attention==='asks') {
          const cases=[
            {case_id:'c1',name:'Invoice 128',automation_id:'i1',playbook:'getting_paid',reminder_ask_id:'a1'},
            {case_id:'c2',name:'Sam',automation_id:'i2',playbook:'support',chat_session_id:'s2',reply_pending:true},
          ].filter(c=>!decided.has(c.case_id)).map(c=>({...c,since:now,pending:true,reason:'Check reply',automation_name:'Store'}));
          return {result:{cases,total:cases.length}};
        }
        if (!attention) return undefined;
        const cases = [
          {case_id:'slot',name:'Maya R.',automation_name:'Shop inbox',automation_id:'dsh_mail',playbook:'booking',
            since:now-3600000,next_at:now+60000,updated_at:now,reason:'Requested time unavailable',pending:false,conflict:{id:'missed'}},
          {case_id:'case2',name:'Alex',automation_name:'Store',automation_id:'dsh_2',playbook:'sales',
            since:now-3200000,updated_at:now,reason:'You took over',pending:false},
          {case_id:'case3',name:'Jo',automation_name:'Orders',automation_id:'dsh_3',playbook:'support',
            since:now-3100000,updated_at:now,reason:'Waiting for your approval',pending:true},
        ].slice(answered?1:0);
        return {result:{total:cases.length,cases}};
      }
      case 'ai_automation.case.offer': {
        const edit = args.edit as {body:string}|undefined;
        const confirm = args.confirm as {body:string}|undefined;
        if (confirm) { answered=true; writes.push({method,args}); }
        return {result:{review_id:edit?'edited':'original',body:confirm?.body??edit?.body??'Would Friday at 4 PM or 5 PM work?',
          recipient:'maya@example.org',subject:'Re appointment',openings:['4 PM','5 PM'],afternoon_option:true,sent:answered}};
      }
      case 'ai_automation.playbook.results': {
        const sample={value:0,samples:0,cases:[]};
        const base={version:'v2',from:now-86400000,until:now,sampled:['slot'],missing:['slot'],limited:false,results:[],
          confirmed:sample,waiting:{...sample,value:null},unresolved:{value:1,samples:1,cases:['slot']},
          intervention:sample,correction:sample,handled:{...sample,value:null},timeToApproval:{...sample,value:null},
          actionsPerOutcome:{...sample,value:null}};
        return {result:{current:base,prior:{...base,version:'v1',from:base.from-86400000,until:base.from,missing:[],
          sampled:['case1'],unresolved:sample,confirmed:{value:1,samples:1,cases:['case1']},results:[{label:'Booking confirmed',cases:['case1']}]},beforeTracking:1}};
      }
      case 'ai_automation.playbook.versions':
      case 'ai_automation.playbook.draft': {
        if (!paired) return;
        if (method==='ai_automation.playbook.draft') {
          writes.push({method,args});
          rule=args.rule?{id:'draft1',rule:args.rule,base:'v2'}:undefined;
        }
        return {result:{automation_id:'dsh_mail',open:3,more:false,draft:rule,versions:[
          {id:'v2',at:now,rules:dishes[0]!.ai_automation},
          {id:'v1',at:now-86400000,rules:{playbook:'booking',grid:{preset:'hands_off'},
            booking:{app:'calcom',event_type:'42',afternoons_only:true}}},
        ]}};
      }
      case 'ai_automation.cases.live': {
        const group = args.group || 'attention';
        const cases = group === 'attention' ? [booking
          ? { case_id:'slot',name:'Maya R.',updated_at:now,reason:'Requested time unavailable',
            review:{pending:false},conflict:{id:'missed',wanted:'Thursday at 2 PM',kept} }
          : { case_id:'case1',name:'Weekend hours',updated_at:now,reason:'Waiting for your approval' }]
          : group === 'waiting' ? [{ case_id:'waiting', name:'Eli D.', updated_at:now,reason:'Waiting for a reply' }] : [];
        if (attention==='paged' && group==='attention') cases.unshift({case_id:'waiting',name:'Eli D.',updated_at:now,reason:'Check the case'});
        const actions = [
          {case_id:'case1',at:now,incident:'normal',rank:4,ran:false,corrected:true},
          {case_id:'return',at:now-500,incident:'normal',rank:4,ran:true,corrected:true},
          {case_id:'other',at:now-600,ran:false,corrected:false},
        ];
        return {result:{automation_id:'dsh_mail',group,counts:{attention:1,waiting:1,working:0,completed:0,closed:0},
          outcomes:[],cases,since:now-30*86400000,review:{actions,more:false,versions:paired,
          afternoons:{affected:1,unchanged:2,unknown:4,examples:['slot'],corrected:answered},
          conflicts:{eligible:3,insufficient:1,manual:2,unknown:4,examples:['slot']}}}};
      }
      case 'ai_automation.case.alternatives': {
        const body='Would Thursday at 4 PM or 5 PM work?';
        if (args.reviewed===body) { kept=true; writes.push({method,args}); }
        return {result:{body,kept,chat_session_id:'chat1'}};
      }
      case 'mail.work.search': return {result:{emails:[{subject:'Delivery update',from:'Shop',slug:'shop',record_id:'m1',thread_id:null}],warnings:[]}};
      case 'ai_automation.case.explain_mail': return {result:{recorded:true,reason:'Left alone because it was sent automatically.'}};
      case 'ai_automation.cases.list': return { result: { cases: [
        { name: 'Weekend hours', case_id: 'case1', updated_at: now },
        { name: 'Old question', case_id: 'slow', updated_at: now - 2000 },
        { name: 'Return request', case_id: 'return', updated_at: now - 4000 },
      ] } };
      case 'ai_automation.case.history': {
        if (args.case_id === 'slot' || args.case_id === 'waiting') return { result:{current:{
          automation_id:'dsh_mail',case_id:args.case_id,chat_session_id:'chat1',rank:'normal',
          life:{playbook:'booking',state:'requested',handed_over:false,closed:false},updated_at:now,created_at:now-900000},
          pending:0,events:[{at:now-20000,position:1,kind:'mail'}]} };
        if (args.case_id === 'slow') await blocked;
        const held = args.case_id === 'case1' ? hasCase : args.case_id !== 'slow';
        return { result: { current: { automation_id: 'dsh_mail', case_id: args.case_id, chat_session_id: 'chat1',
          rank: 'normal', life: { playbook: 'support', state: 'open', handed_over: held, closed: false },
          updated_at: now, created_at: now - 900000 }, pending: held ? 0 : 1, events: [
          { at: now, position: 10, kind: 'action', action: { action_id: 'a1', tool_name: held ? 'work.create' : 'case.reply',
            turn_id: 'turn1', decision: 'ask', ...(held ? { outcome: 'denied' } : {}), decided_at: now,
            grid: { action_rank: 4, incident_rank: 'normal', preset: 'balanced', cell: 'ask_until_learned',
              term: null, pieces: ['in rehearsal: every action asks until you switch Auto on'] } } },
          { at: now - 800000, position: 2, kind: 'mail' },
        ] } };
      }
      case 'dishes.history': return { result: { runs: args.dish_id === 'dsh_order' ? [
        { run_id: 'r1', started_at: now, trigger_source: 'event', commit_status: 'succeeded', config: null },
      ] : [] } };
      case 'execution.list': {
        const rule = args.automation_rule as { kind: string; id: string };
        if (args.recipe_id !== 'record-order' || rule?.kind !== 'event_trigger' || rule.id !== 'tr_1') return undefined;
        return { result: { ...(!legacy && { automation_rule: rule }), runs: [
          { run_id: 'r1', started_at: now, status: 'succeeded' },
        ] } };
      }
      case 'execution.decisions.get': return { result: { decisions: [] } };
      case 'execution.get': return { result: { run: { audit: { run_id: 'r1', recipe_id: 'record-order',
        started_at: now, finished_at: now + 12000, status: 'succeeded', trigger_source: 'event',
        run_yield: { steps_run: 1, steps_skipped: 1, skipped_step_ids: ['create_invoice'] } },
        approvals: { checkpoints: [] }, gateway: { per_call_trace: [
          { tool: 'fetch_old_order', ingredient: 'orders', verdict: 'succeeded', decision: 'allowed', dispatched_at: now + 4000 },
        ] }, workflow_id: 'wf_1' } } };
      case 'execution.workflows.get': return { result: { workflow: { workflow: { workflow_id: 'wf_1', state: 'waiting', entry: 'record' },
        branches: [{ branch_id: 'b1', knots: [
          { chain_id: 'r1', recipe_id: 'record-order', at: now, ended_at: now + 12000, reason: 'done', decisions: [] },
          { chain_id: 'r2', recipe_id: 'send-receipt', dish_id: 'dsh_receipt', at: now + 14000, held: 'owner', decisions: [] },
        ] }, { branch_id: 'other', knots: [{ chain_id: 'r0', recipe_id: 'unrelated', at: now, decisions: [] }] }] } } };
      case 'chat.schedules.list': return { result: [prompt] };
      case 'chat.schedule.runs.list': return { result: { schedule_id: 'daily', session_id: 'chat_1', next_cursor: null,
        runs: [{ occurrence_id: 'a', trigger: 'scheduled', due_at: now, queued_at: now + 1, turn_id: 'turn1', revision: 1,
          time_zone: 'UTC', outcome: { status: 'needs_approval', plan_id: 'plan1' } }] } };
      default: return undefined;
    }
  });
  await page.context().addInitScript(() => {
    const call = (window as unknown as { __flowFixture: NonNullable<Window['__connectionsFixture']> }).__flowFixture;
    window.__connectionsFixture = (method, args) => call(method, args);
  });
  return { calls, release, writes, overrides, interruptNext:(method:string)=>failures.add(method), changeReply:()=>{stale=true;}, concurrentEdit: () => { dishes[0]!.ai_automation!.grid.preset = 'cautious'; } };
};

test('View flow separates the configured permissions from a selected case and ignores stale reads', async ({ page }) => {
  const { calls, release } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation`);
  const open = page.getByRole('link', { name: 'View flow for Shop inbox', exact: true });
  await expect(open).toBeVisible();
  expect(calls).not.toContain('ai_automation.cases.list');
  await open.click();
  await expect(page.getByRole('heading', { name: 'Shop inbox' })).toBeVisible();
  await expect(page.getByRole('button', { name: /New email in shop/ })).toBeVisible();
  await page.getByRole('button', { name: /Check the message/ }).click();
  await expect(page.getByRole('complementary', { name: 'Step details' })).toContainText('Shop opening hours');
  const details = page.getByRole('complementary', { name: 'Step details' });
  await expect(details.getByRole('link', { name: /Edit AI settings/ })).toHaveAttribute('href', '#automation/dishes/dsh_mail/settings');
  await page.getByRole('button', { name: /Ask you/ }).click();
  await expect(details).toContainText('A discount needs your approval.');
  await page.getByRole('button', { name: 'What happened' }).click();
  await expect(page.getByRole('button', { name: /Waiting for your approval/ })).toBeVisible();
  await expect(details.getByRole('link', { name: /Open Approvals/ })).toHaveAttribute('href', '#approvals');
  await page.getByRole('button', { name: /A reply to the customer/ }).click();
  await expect(details).toContainText('every action asks until you switch Auto on');
  const picker = page.getByRole('combobox', { name: 'Case', exact: true });
  await picker.selectOption('1');
  await expect.poll(() => calls.filter(name => name === 'ai_automation.case.history').length).toBe(2);
  await picker.selectOption('2');
  await expect(page.getByRole('button', { name: /You denied it/ })).toBeVisible();
  release();
  await expect(page.getByRole('button', { name: /With you/ })).toBeVisible();
  await expect(picker).toHaveValue('2');
  await page.getByRole('button', { name: 'How it works' }).click();
  await expect(page.getByRole('button', { name: /A reply to the customer/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'What happened' }).click();
  await expect(page.getByRole('button', { name: /With you/ })).toBeVisible();
  await expect(picker).toHaveValue('2');
  expect(calls.filter(name => /^dishes\.(update|create)|chat\.send|execution\.retry|workflows\.replay/.test(name))).toEqual([]);
});

test('a phone shows the planned branches and the actual recorded run, including the linked approval', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await expect(page.getByRole('button', { name: /Skip this step if/ })).toContainText('Already paid is yes');
  await expect(page.locator('body')).not.toContainText('private input');
  await page.getByRole('button', { name: /Customer receipts/ }).click();
  const details = page.getByRole('complementary', { name: 'Step details' });
  await expect(details.getByRole('link', { name: /View related flow/ })).toHaveAttribute('href', '#automation/flow/triggers/tr_2');
  await page.getByRole('button', { name: 'What happened' }).click();
  await expect(page.getByRole('button', { name: /Fetch old order/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Customer receipts/ })).toContainText('Waiting for your approval');
  await expect(page.locator('body')).not.toContainText('Unrelated');
  await page.getByRole('button', { name: /1 step ran/ }).click();
  await expect(details).toContainText('Skipped · Create invoice');
  await page.getByRole('button', { name: /Workflow · Waiting for you/ }).click();
  await expect(details.getByRole('link', { name: /Open entire workflow/ })).toHaveAttribute('href', '#automation/workflows/wf_1');
  expect(await page.locator('.automation-flow').evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1240, height: 860 });
  await expect(details.getByRole('link', { name: /Open entire workflow/ })).toBeVisible();
  await expect.poll(() => details.evaluate(el => el.closest('li') === null)).toBe(true);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(() => details.evaluate(el => el.previousElementSibling?.getAttribute('aria-pressed'))).toBe('true');
});

test('a phone shows what another automation does on the step it is about, and leads to that automation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const server = await fixture(page);
  const others = [{ dish_id: 'dsh_receipt', name: 'Customer receipts' }];
  server.overrides.set('dishes.conflicts', ({ dish_id }) => ({ automations: dish_id !== 'dsh_order' ? [] : [{ dish_id, name: 'New orders', conflicts: [
    { kind: 'gives_way', text: '“Shop inbox” takes new emails to shop@example.org first. One it takes does not start this automation.', others: [{ dish_id: 'dsh_mail', name: 'Shop inbox' }] },
    { kind: 'same_field', step_id: 'create_invoice', text: '“Customer receipts” also sets the status of the same invoice. Both start at the same time, and the last one to finish decides.', others },
  ] }] }));
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  const step = page.locator('.af-node').filter({ hasText: 'Create invoice' });
  await expect(step).toContainText('“Customer receipts” also sets the status of the same invoice.');
  await expect(page.locator('.af-node').first()).toContainText('“Shop inbox” takes new emails to shop@example.org first.');
  await expect(page.locator('.af-meets')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await step.click();
  await page.locator('#af-inspect').getByRole('link', { name: 'View “Customer receipts”' }).click();
  await expect(page).toHaveURL(/#automation\/flow\/dishes\/dsh_receipt$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Customer receipts');
  await expect(page.locator('.af-meets')).toHaveCount(0);
});

test('a rule shows its own runs only when the server confirms the rule filter', async ({ page }) => {
  await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/triggers/tr_1`);
  await page.getByRole('button', { name: 'What happened' }).click();
  await expect(page.getByRole('button', { name: /Fetch old order/ })).toBeVisible();
});

test('ignores a legacy server’s unfiltered runs for a specific rule', async ({ page }) => {
  const { calls } = await fixture(page, true);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/triggers/tr_1`);
  await page.getByRole('button', { name: 'What happened' }).click();
  await expect(page.getByRole('alert')).toContainText('could not verify which runs belong to this rule');
  expect(calls).toContain('execution.list');
  expect(calls).not.toContain('execution.get');
});

test('a failed timer review cannot undo a newer dish pause, even though both states look stopped', async ({ page }) => {
  const { overrides, calls, interruptNext } = await fixture(page);
  const dish = { recipe_id: 'record-order', dish_id: 'dsh_order', name: 'Orders', enabled: true, config_overlay: {} };
  const timer = { ...dish, auto_disabled: true, consecutive_failures: 5, last_failure_reason: 'Reconnect the shop.',
    switch_revision: 'a'.repeat(64), interval_ms: 3600000, next_run_at: null };
  overrides.set('dishes.list', () => ({ dishes: [dish] }));
  overrides.set('auto_run.list', () => ({ entries: [timer] }));
  overrides.set('execution.list', args => ({ automation_rule: args.automation_rule, runs: [] }));
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/auto-run/dsh_order`);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Re-arm').click();
  await expect(page.getByRole('dialog')).toContainText('Reconnect the shop.');
  dish.enabled = timer.enabled = false;
  timer.switch_revision = 'b'.repeat(64);
  await button('Re-arm now').click();
  await expect(page.getByRole('dialog')).toContainText('flow changed');
  await button('Close').click();
  await expect(page.getByRole('link', { name: /Review dish/ })).toBeVisible();
  expect(calls).not.toContain('auto_run.update');
  interruptNext('dishes.list');
  await button('Refresh').click();
  await expect(page.getByRole('alert')).toContainText('Refresh before making changes');
  await button('What happened').click();
  await button('How it works').click();
  await expect(page.getByText('Unverified', { exact: true })).toBeVisible();
  await expect(button('Change a step')).toHaveCount(0);
  await button('Refresh').click();
  await expect(page.getByRole('link', { name: /Review dish/ })).toBeVisible();
});

test('a phone restores the same recipe step after reordering and distinguishes two local 9 AM starts', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 620 });
  const { overrides } = await fixture(page);
  const steps = Array.from({ length: 16 }, (_, i) => ({ id: 'order_' + i, op: 'shop.order.get' }));
  const recipe = { recipe_id: 'record-order', metadata: { name: 'Read orders' }, steps };
  overrides.set('recipe.get', () => ({ recipe: { recipe } }));
  overrides.set('triggers.list', () => ({ triggers: [] }));
  overrides.set('schedules.list', () => ({ schedules: ['America/Los_Angeles', 'America/New_York'].map((time_zone, i) => ({
    recipe_id: recipe.recipe_id, dish_id: 'dsh_order', schedule_id: 'schedule-' + i, time_zone, enabled: !i,
    cron_expression: '0 9 * * *', next_run_at: null,
  })) }));
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await page.getByRole('button', { name: 'Change a step' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: /Los_Angeles.*On/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /New_York.*Off/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Try it' }).click();
  await dialog.getByRole('radio', { name: /New_York.*Off/ }).check();
  await dialog.getByRole('button', { name: 'Show example path' }).click();
  await expect(page.getByText(/This start is paused/)).toBeVisible();
  await page.getByRole('button', { name: 'Clear example' }).click();
  await page.getByLabel('Jump to step').selectOption({ label: '16 · Order 14' });
  const details = page.getByRole('complementary', { name: 'Step details' });
  await expect(details).toContainText('order_14');
  steps.shift();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(details).toContainText('Step 15 of 16', { ignoreCase: true });
  await expect(details).toContainText('order_14');
  await page.getByRole('button', { name: 'Back to step' }).click();
  await expect(page.getByRole('button', { name: /Order 14/ })).toBeFocused();
});

test('refresh and Back verify and restore an older run by ID and distinguish missing history from an empty list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const { overrides } = await fixture(page);
  const rows = Array.from({ length: 54 }, (_, i) => ({
    run_id: 'order-' + (100000 + i), started_at: now - 60000 * i, commit_status: 'succeeded',
    run_yield: { steps_run: 16, steps_skipped: 0, items_total: 3, items_failed: i === 50 ? 3 : 0 },
  }));
  overrides.set('dishes.history', ({ limit }) => ({ runs: rows.slice(0, Number(limit)) }));
  overrides.set('execution.get', ({ run_id }) => {
    const row = rows.find(item => item.run_id === run_id)!;
    return { run: { audit: { ...row, status: row.commit_status, recipe_id: 'record-order', recipe_hash: 'fixture',
      finished_at: row.started_at + 1, duration_ms: 1, origin: { actor: 'system', label: 'system', channel: 'reactive' },
      trigger_source: 'auto_run', instance_id: null, errors: [] },
      links: [], errors: [], gateway: { policy_result: 'allowed', per_call_trace: [] }, approvals: { checkpoints: [] } } };
  });
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await page.getByRole('button', { name: 'What happened' }).click();
  await page.getByRole('button', { name: 'Load older runs' }).click();
  const picker = page.getByLabel('Automation run');
  await picker.selectOption({ index: 50 });
  const outcome = page.getByRole('region', { name: 'Run outcome' });
  await expect(outcome).toContainText('3 of 3 items failed');
  await expect(picker.locator('option:checked')).toContainText('All items failed');
  const pane = page.locator('[data-recued-webclient-content]');
  expect(await pane.evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(true);
  rows.shift();
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
  await refresh.click();
  await expect(picker).toHaveValue('49');
  await expect(outcome).toContainText('order-100050');
  await page.getByRole('button', { name: /Execution finished/ }).click();
  await page.getByRole('link', { name: /Open run in Logs/ }).click();
  await expect(page).toHaveURL(/#logs\/order-100050$/);
  // The hash changes before the shell mounts Logs. Exercise a real return from the run.
  await expect(page.locator('[data-recued-logs-yield]').first()).toContainText(/All 3/);
  await page.goBack();
  await expect(picker).toHaveValue('49');
  await expect(page.getByRole('button', { name: /Execution finished/ })).toBeFocused();
  rows.splice(49, 1);
  await refresh.click();
  await expect(page.getByText(/previous run is no longer available/)).toBeVisible();
  await expect(page.getByText('No recorded runs')).toHaveCount(0);
  await picker.selectOption('0');
  await expect(outcome).toContainText('order-100001');
});

test('a scheduled prompt links to its own recorded approval in Chat', async ({ page }) => {
  await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/prompts/daily`);
  await expect(page.getByRole('button', { name: /Review the tasks due today/ })).toBeVisible();
  await page.getByRole('button', { name: 'What happened' }).click();
  await expect(page.getByRole('button', { name: /Needs approval/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Review approval/ })).toHaveAttribute('href', /plan1/);
});

test('a local sample highlights the approval path, then a reviewed preset changes only the grid', async ({ page }) => {
  const { calls, writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Try it' }).click();
  await dialog.getByLabel('Sample message').fill('What time are you open?');
  await dialog.getByRole('button', { name: 'Show example path' }).click();
  await expect(page.getByText('Example only')).toBeVisible();
  await expect(page.getByRole('button', { name: /Ask you/ })).toHaveAttribute('data-example-path', '');
  expect(writes).toHaveLength(0);
  expect(calls).not.toContain('ai_automation.rehearsal.presets');
  await page.getByRole('button', { name: 'Clear example' }).click();
  await page.getByRole('button', { name: /Ask before acting/ }).click();
  await page.getByRole('button', { name: 'Change approval rules' }).click();
  await dialog.getByLabel('What to change').selectOption('cautious');
  await dialog.getByRole('button', { name: 'Review changes' }).click();
  await expect(dialog).toContainText('1 of 8');
  await expect(dialog).toContainText('Auto stays off');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog.getByLabel('What to change')).toHaveValue('cautious');
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Review changes' }).click();
  await dialog.getByRole('button', { name: 'Save approval rules' }).click();
  await expect(page.getByText(/AI settings saved/)).toBeVisible();
  expect(writes).toMatchObject([{ method: 'dishes.update', args: { dish_id: 'dsh_mail',
    expected_ai_automation: { grid: { preset: 'balanced' } },
    ai_automation: { grid: { preset: 'cautious' }, knowledge: { memory_ids: ['hours'] }, inbox: { slug: 'shop' } } } }]);
  expect(calls).not.toContain('ai_automation.auto.switch_on');
});

test('a stale pause cannot overwrite settings changed while the owner was reviewing', async ({ page }) => {
  const { concurrentEdit, writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  await page.getByRole('button', { name: 'Pause AI' }).click();
  concurrentEdit();
  await page.getByRole('button', { name: 'Pause now' }).click();
  await expect(page.getByRole('dialog')).toContainText('flow changed');
  expect(writes).toHaveLength(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Pause AI' }).click();
  await page.getByRole('button', { name: 'Pause now' }).click();
  await expect(page.getByRole('button', { name: 'Resume AI' })).toBeVisible();
  expect(writes[0]?.args.ai_automation).toMatchObject({ paused: true, grid: { preset: 'cautious' } });
});

test('case decisions explain the recorded check and take over only the selected case', async ({ page }) => {
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  await page.getByRole('button', { name: 'What happened' }).click();
  await page.getByRole('button', { name: /A reply to the customer/ }).click();
  await page.getByRole('button', { name: 'Why this decision?' }).click();
  await expect(page.getByRole('dialog')).toContainText('every action asks until you switch Auto on');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Take over' }).click();
  const review = page.getByRole('dialog');
  await expect(review).toContainText('Weekend hours');
  await review.getByRole('button', { name: 'Cancel' }).click();
  expect(writes).toHaveLength(0);
  await page.getByRole('button', { name: 'Take over' }).click();
  await review.getByRole('button', { name: 'Take over' }).click();
  await expect(page.getByRole('button', { name: /With you/ })).toBeVisible();
  await page.getByRole('button', { name: 'Hand back' }).click();
  await review.getByRole('button', { name: 'Hand back' }).click();
  await expect(page.getByText(/checking the latest message/)).toBeVisible();
  expect(writes).toEqual(['take_over', 'hand_back'].map(action => ({ method: 'ai_automation.case.' + action, args: { case_id: 'case1' } })));
});

test('a phone rejects a duplicate success rule and adds the exact reviewed failure branch', async ({ page }) => {
  await page.setViewportSize({ width: 345, height: 740 });
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await page.getByRole('button', { name: 'Add a step' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Automation', exact: true }).selectOption('dsh_receipt');
  await dialog.getByRole('button', { name: 'Review new step' }).click();
  await expect(dialog).toContainText('already connects');
  await dialog.getByRole('combobox', { name: 'When', exact: true }).selectOption('failed');
  await dialog.getByRole('button', { name: 'Review new step' }).click();
  await expect(dialog).toContainText('fails or is refused');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(writes).toEqual([]);
  await dialog.getByRole('button', { name: 'Connect automations' }).click();
  await expect(page.getByRole('button', { name: /Customer receipts.*On failure/ })).toBeVisible();
  expect(writes).toMatchObject([{ method: 'triggers.create', args: { after_dish_id: 'dsh_order',
    dish_id: 'dsh_receipt', recipe_id: 'send-receipt', enabled: true, pattern: 'run.record-order.dsh_order.failed' } }]);
});

test('on a phone, an email of the owner’s kind starts the next automation once the owner said when', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await page.getByRole('button', { name: 'Add a step' }).click();
  const dialog = page.getByRole('dialog');
  const field = (name: string) => dialog.getByRole('combobox', { name, exact: true });
  const review = dialog.getByRole('button', { name: 'Review new step' });
  await expect(field('When')).toBeVisible();
  await expect(field('Kind of email')).toBeHidden();
  await field('When').selectOption({ label: 'An email is read' });
  await field('Automation').selectOption('dsh_receipt');
  // Nothing was chosen for the owner: no kind, and then no "only when" either.
  await review.click();
  await expect(field('Only when')).toHaveCount(0);
  await field('Kind of email').selectOption({ label: 'Answer to the order' });
  await expect(dialog).toContainText('Whether the order is approved.');
  await review.click();
  await expect(field('Must be')).toHaveCount(0);
  await field('Only when').selectOption({ label: 'Approved' });
  await field('Must be').selectOption({ label: 'Yes' });
  await expect(dialog).toContainText('receives what was read from the email');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await review.click();
  await expect(dialog).toContainText('“Customer receipts” starts on an answer to the order read from mail, when approved becomes yes.');
  expect(writes).toEqual([]);
  await dialog.getByRole('button', { name: 'Add this start' }).click();
  await expect(page.getByRole('button', { name: /Customer receipts.*By email/ })).toBeVisible();
  expect(writes).toEqual([{ method: 'triggers.create', args: { recipe_id: 'send-receipt', publisher_id: 'recued-core', dish_id: 'dsh_receipt',
    after_dish_id: 'dsh_order', on: 'mail_fact.custom_order_answer', fields: ['approved'], where: { approved: true }, enabled: true } }]);
});

test('at a desk, the fields of an email come and go with the choice, and the step can be taken out again', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await page.getByRole('button', { name: 'Add a step' }).click();
  const dialog = page.getByRole('dialog');
  const field = (name: string) => dialog.getByRole('combobox', { name, exact: true });
  await field('When').selectOption({ label: 'An email is read' });
  await field('Kind of email').selectOption({ label: 'Answer to the visit' });
  await expect(dialog).toContainText('No template reads this kind now');
  await field('Only when').selectOption({ label: 'Number' });
  await expect(dialog.getByRole('textbox', { name: 'Must be' })).toBeVisible();
  await field('Only when').selectOption({ label: 'Always: any such email' });
  await expect(dialog.getByRole('textbox', { name: 'Must be' })).toHaveCount(0);
  await field('Next step').selectOption('notice');
  await dialog.getByLabel('Message').fill('The visit was answered.');
  // Back to the run and hidden again, the fields of the email stop nothing.
  await field('When').selectOption({ label: 'The recipe succeeds' });
  await expect(field('Kind of email')).toBeHidden();
  await dialog.getByRole('button', { name: 'Review new step' }).click();
  await expect(dialog).toContainText('After every future run of “New orders” that succeeds.');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await field('When').selectOption({ label: 'An email is read' });
  await dialog.getByRole('button', { name: 'Review new step' }).click();
  await expect(dialog).toContainText('It comes with an answer to the visit read from mail, on every change.');
  await dialog.getByRole('button', { name: 'Add this step' }).click();
  await page.getByRole('button', { name: /Notification.*By email/ }).click();
  await page.getByRole('button', { name: 'Take out of this flow' }).click();
  await dialog.getByRole('button', { name: 'Take it out' }).click();
  await expect(page.getByRole('button', { name: /By email/ })).toHaveCount(0);
  expect(writes.map(({ method }) => method)).toEqual(['recipe.save', 'dishes.create', 'triggers.create', 'triggers.update']);
  expect(writes[2]!.args).toMatchObject({ after_dish_id: 'dsh_order', dish_id: 'dsh_follow', on: 'mail_fact.custom_visit_answer' });
  expect(writes[3]!.args).toEqual({ trigger_id: 'new', after_dish_ids: [] });
});

test('changing instructions pins the revision and keeps the existing schedule', async ({ page }) => {
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/prompts/daily`);
  await page.getByRole('button', { name: /Ask in Chat/ }).click();
  await page.getByRole('button', { name: 'Edit prompt' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Instructions').fill('Show overdue tasks first.');
  await dialog.getByRole('button', { name: 'Review changes' }).click();
  await expect(dialog).toContainText('Review the tasks due today.');
  await dialog.getByRole('button', { name: 'Save prompt' }).click();
  await expect(page.getByRole('button', { name: /Ask in Chat/ })).toContainText('Show overdue tasks first.');
  expect(writes).toEqual([{ method: 'chat.schedule.update', args: {
    schedule_id: 'daily', expected_revision: 1, prompt: 'Show overdue tasks first.',
  } }]);
});

test('a reminder saves an inert recipe before connecting it to the reviewed outcome', async ({ page }) => {
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await page.getByRole('button', { name: 'Add a step' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Next step' }).selectOption('reminder');
  await dialog.getByLabel('Message').fill('Review the packing list.');
  await dialog.getByLabel('Delay in minutes').fill('45');
  await dialog.getByRole('button', { name: 'Review new step' }).click();
  await expect(dialog).toContainText('45 minutes');
  expect(writes).toEqual([]);
  await dialog.getByRole('button', { name: 'Add this step' }).click();
  await expect(page.getByRole('button', { name: /Reminder.*On success/ })).toBeVisible();
  expect(writes.map(item => item.method)).toEqual(['recipe.save', 'dishes.create', 'triggers.create']);
  expect(writes[0]?.args.recipe).not.toHaveProperty('event_triggers');
  expect(JSON.stringify(writes[0]?.args.recipe)).not.toContain('packing list');
  expect(writes[1]?.args.config_overlay).toEqual({ message: 'Review the packing list.' });
  expect(writes[2]?.args).toMatchObject({ dish_id: 'dsh_follow', pattern: 'run.record-order.dsh_order.completed' });
});

test('opens the existing scenario editor from the selected start without activating it', async ({ page }) => {
  const { calls, writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_order`);
  await page.getByRole('button', { name: 'Test or edit this rule' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Event pattern')).toHaveValue('data.orders.*.order.created');
  await expect(dialog.getByRole('button', { name: 'Save scenario version' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  expect(calls).toContain('automation.rehearsal.get');
  expect(calls).not.toContain('automation.rehearsal.activate');
  expect(writes).toEqual([]);
});

test('sharing another note names the expanded audience before any change', async ({ page }) => {
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  await page.getByRole('button', { name: 'Change a step' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Choose shared notes' }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Shop opening hours' })).toBeChecked();
  await dialog.getByRole('checkbox', { name: 'Returns policy' }).check();
  await dialog.getByRole('button', { name: 'Review changes' }).click();
  await expect(dialog).toContainText('quote “Returns policy” to anyone who writes');
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Save shared notes' }).click();
  await expect(page.getByText(/AI settings saved/)).toBeVisible();
  expect(writes).toMatchObject([{ method: 'dishes.update', args: { dish_id: 'dsh_mail',
    ai_automation: { grid: { preset: 'balanced' }, knowledge: { memory_ids: ['hours', 'returns'] } } } }]);
});

test('changing case reminders and connecting a real resolution never treats a finished recipe as a resolution', async ({ page }) => {
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  await page.getByRole('button', { name: 'Change a step' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Edit case steps' }).click();
  await dialog.getByRole('checkbox', { name: 'No reply after we write' }).check();
  await dialog.getByRole('button', { name: 'Review changes' }).click();
  expect(writes).toEqual([]);
  await dialog.getByRole('button', { name: 'Save case steps' }).click();
  await expect(page.getByRole('button', { name: /No reply for 2 days/ })).toBeVisible();
  await page.getByRole('button', { name: 'Add a step' }).click();
  await expect(dialog.getByRole('combobox', { name: 'When', exact: true })).toBeVisible();
  await dialog.getByLabel('Start from').selectOption('resolved');
  await expect(dialog.getByRole('combobox', { name: 'When', exact: true })).toBeHidden();
  await dialog.getByRole('combobox', { name: 'Automation', exact: true }).selectOption('dsh_receipt');
  await dialog.getByRole('button', { name: 'Review new step' }).click();
  await dialog.getByRole('button', { name: 'Connect automations' }).click();
  await expect(page.getByRole('button', { name: /Support case resolved.*Customer receipts/ })).toBeVisible();
  expect(writes[1]?.args).toMatchObject({ after_dish_id: 'dsh_mail', dish_id: 'dsh_receipt', pattern: 'case.dsh_mail.resolved.state_changed' });
  await page.getByRole('link', { name: 'Use as template' }).click();
  await expect(page.locator('.af-node').filter({ hasText: 'No reply for 2 days' })).toBeVisible();
  await expect(page.locator('.af-node').filter({ hasText: 'Customer receipts' })).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

test('live cases separate a one-time recovery from a reviewed rule and preserve the approval grid', async ({ page }) => {
  const { calls, writes } = await fixture(page, false, true);
  await page.goto(`${HARNESS_URL}?automation=rules&server_profiles=multiple#automation/flow/dishes/dsh_mail`);
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await button('Live cases').click();
  await expect(page.getByRole('heading',{name:'Maya R.'})).toBeVisible();
  await page.getByRole('button',{name:/Waiting for a reply/}).click();
  await expect(page.getByRole('heading',{name:'Eli D.'})).toBeVisible();
  await page.getByRole('button',{name:/Needs you/}).click();
  await button('Prepare two new options').click();
  await expect(page.getByText('Would Thursday at 4 PM or 5 PM work?')).toBeVisible();
  expect(writes).toEqual([]);
  await button('Save draft in Chat').click();
  await expect(page.getByRole('link',{name:/Review draft in Chat/})).toBeVisible();
  expect(writes).toMatchObject([{method:'ai_automation.case.alternatives',args:{automation_id:'dsh_mail',case_id:'slot',
    conflict_id:'missed',reviewed:'Would Thursday at 4 PM or 5 PM work?'}}]);
  await button('Just this time').click();
  await expect(page.getByText('No future rule changed.')).toBeVisible();
  expect(writes).toHaveLength(1);
  await page.reload();
  await button('Live cases').click();
  await expect(page.getByRole('link',{name:/Review draft in Chat/})).toBeVisible();
  await button('Draft alternatives next time').click();
  await expect(page.getByText(/3 availability checks/)).toBeVisible();
  await expect(page.getByText(/4 other booking cases/)).toBeVisible();
  await button('Save rule as draft').click();
  await expect(page.getByText(/Draft saved in this browser/)).toBeVisible();
  await page.reload();
  await button('Make it better').click();
  await expect(page.getByText('Saved draft',{exact:true})).toBeVisible();
  await button('Review and apply').click();
  expect(writes).toHaveLength(1);
  await button('Apply rule').click();
  await expect(page.getByText(/AI settings saved/)).toBeVisible();
  expect(writes[1]?.args).toMatchObject({dish_id:'dsh_mail',ai_automation:{booking:{prepare_alternatives:true,event_type:'42'},
    grid:{preset:'balanced'}},expected_ai_automation:{booking:{event_type:'42'}}});
  expect(calls).not.toContain('mail.send');
});

test('an owner on a phone checks skipped mail, takes over one case, then inspects repeated corrections without applying them', async ({page}) => {
  await page.setViewportSize({width:360,height:780});
  const { writes } = await fixture(page);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await button('Live cases').click();
  await page.getByRole('button',{name:/Why didn’t/}).click();
  await page.getByLabel('Subject or sender').fill('delivery');
  await button('Find email').click();
  await page.getByRole('combobox',{name:'Email',exact:true}).selectOption('0');
  await expect(page.getByText('Recorded decision',{exact:true})).toBeVisible();
  await expect(page.getByText(/sent automatically/)).toBeVisible();
  await button('Back to cases').click();
  await button('Take over').click();
  await expect(page.getByRole('heading',{name:'Take over this case?'})).toBeVisible();
  expect(writes).toEqual([]);
  await button('Take over').click();
  await expect(button('Hand back')).toBeVisible();
  await button('Make it better').click();
  await expect(page.getByText(/You edited, declined or corrected 2/)).toBeVisible();
  await expect(page.getByText(/Missing evidence · 1/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await button('Review and apply').click();
  await button('Cancel').click();
  expect(writes).toMatchObject([{method:'ai_automation.case.take_over',args:{case_id:'case1'}}]);
});

test('Needs you keeps the exact case across Today and Overview and approves only the final edited reply', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  const {writes,interruptNext} = await fixture(page,false,true,true);
  await page.goto(`${HARNESS_URL}?automation=rules&server_profiles=multiple#today`);
  const queue=page.getByRole('region',{name:'Cases that need you'});
  const button=(name:string)=>queue.getByRole('button',{name,exact:true});
  await expect(queue.getByText(/Requested time unavailable · Due/)).toBeVisible();
  await queue.getByRole('link',{name:'What happened'}).click();
  await expect(page.locator('#af-visit option:checked')).toHaveText('Case slot');
  await page.getByRole('link',{name:'← Today'}).click();
  await button('Next case').click();
  await page.evaluate(()=>{location.hash='automation';});
  await expect(queue.getByRole('button',{name:/Alex/})).toHaveAttribute('aria-expanded','true');
  await queue.getByRole('button',{name:/Maya/}).click();
  await button('Review other times').click();
  await expect(queue.getByText('To maya@example.org')).toBeVisible();
  await button('Edit reply').click();
  const reply=queue.getByRole('textbox');
  await expect(reply).toBeFocused();
  const body='Hi Maya, '+await reply.inputValue();
  await reply.fill(body);
  await button('Review changes').click();
  await expect(queue.getByText(body)).toBeVisible();
  expect(await queue.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(writes).toEqual([]);
  interruptNext('ai_automation.cases.attention');
  await button('Send reply').click();
  await expect(queue.getByRole('status')).toContainText('Waiting for a choice');
  await expect(queue.getByRole('alert')).toContainText('Could not refresh');
  await expect(button('Review other times')).toHaveCount(0);
  await expect(queue.getByRole('link',{name:'Check case history'})).toHaveAttribute('href',/slot/);
  await button('Refresh').click();
  await expect(queue.getByRole('button',{name:/Alex/})).toHaveAttribute('aria-expanded','true');
  expect(writes).toMatchObject([{method:'ai_automation.case.offer',args:{automation_id:'dsh_mail',case_id:'slot',
    conflict_id:'missed',confirm:{review_id:'edited',body}}}]);
});


test('reviews a reminder and an editable support reply with their existing approvals and refuses a changed plan',async({page})=>{
  const {writes,changeReply}=await fixture(page,false,false,'asks');
  await page.goto(`${HARNESS_URL}?automation=rules#automation`);
  const queue=page.getByRole('region',{name:'Cases that need you'});
  const press=(name:string)=>queue.getByRole('button',{name,exact:true}).click();
  await press('Review reminder');
  await expect(queue.getByText('Amount due $40')).toBeVisible();
  expect(writes).toEqual([]);
  await press('Approve reminder');
  await expect(queue.getByRole('status')).toContainText('Check the case history');
  expect(writes).toEqual([{method:'notification.submitAnswer',args:{ask_id:'a1',option_id:'yes'}}]);
  await press('Review reply');
  await expect(queue.getByText('sam@example.org')).toBeVisible();
  changeReply();
  await press('Approve reply');
  await expect(queue.getByRole('alert')).toContainText('request changed');
  expect(writes).toHaveLength(1);
  await press('Back');
  await press('Review reply');
  await press('Edit reply');
  const body='We open at 9 on Tuesday.';
  await queue.getByRole('textbox').fill(body);
  await press('Review changes');
  await expect(queue.getByText(body)).toBeVisible();
  await press('Approve reply');
  await expect(queue.getByRole('status')).toContainText('Decision submitted');
  expect(writes[1]).toEqual({method:'chat.plan.approve',args:{plan_id:'p2',edited_args:{body}}});
});

test('a one-time afternoon correction offers a scoped comparison and never expands permissions',async({page})=>{
  const {writes}=await fixture(page,false,true,true);
  await page.goto(`${HARNESS_URL}?automation=rules#today`);
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await press('Review other times');
  await press('Only offer afternoons this time');
  await expect(page.getByText(/Only this reply/)).toBeVisible();
  await press('Send reply');
  await page.getByRole('link',{name:/Use this next time/}).click();
  await expect(page.getByRole('heading',{name:'Only offer afternoons'})).toBeVisible();
  await expect(page.getByText(/Cases affected · 1. Unaffected · 2. Unknown · 4/)).toBeVisible();
  await press('Review and apply');
  expect(writes).toMatchObject([{method:'ai_automation.case.offer',args:{afternoons:true}}]);
  await press('Apply rule');
  await expect.poll(()=>writes.length).toBe(2);
  const after=writes[1]!.args.ai_automation as {grid:unknown;booking:{afternoons_only?:true}};
  expect(after.booking.afternoons_only).toBe(true);
  expect(after.grid).toEqual((writes[1]!.args.expected_ai_automation as {grid:unknown}).grid);
});

test('restores only compatible rules after review, preserving stricter checks and the other device’s draft',async({page})=>{
  const {writes}=await fixture(page,false,true,false,true);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await press('Make it better');
  await press('Save rule as draft');
  await expect(page.getByText(/Draft saved on the paired server/)).toBeVisible();
  await page.reload();
  await press('Make it better');
  await expect(page.getByText('Saved draft',{exact:true})).toBeVisible();
  await page.getByText('Playbook versions (2)').click();
  await page.locator('[data-live="version:1"]').click();
  await expect(page.getByText(/3 open cases/)).toBeVisible();
  await expect(page.getByText(/Keeping your current approval checks/)).toBeVisible();
  expect(writes).toMatchObject([{method:'ai_automation.playbook.draft',args:{version:'v2',draft:null}}]);
  await press('Restore reviewed rules');
  await expect.poll(()=>writes.length).toBe(2);
  expect(writes[1]).toMatchObject({method:'dishes.update',args:{dish_id:'dsh_mail',expected_playbook:{version:'v2',draft:'draft1'},
    ai_automation:{booking:{afternoons_only:true,event_type:'42'},grid:{preset:'balanced'},inbox:{slug:'shop'}}}});
});

test('on a phone, compare outcomes without counting a waiting offer and open the supporting case',async({page})=>{
  await page.setViewportSize({width:360,height:760});
  const {writes}=await fixture(page,false,true,false,true);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  await page.getByRole('button',{name:'Make it better'}).click();
  await page.getByRole('button',{name:'Compare results'}).click();
  const verified=page.getByRole('row',{name:/Verified outcomes/});
  await expect(verified.locator('td').first()).toContainText('0 (0%)');
  await expect(verified.locator('td').last()).toContainText('1 (100%)');
  await expect(page.getByText('1 earlier case lacks version evidence.')).toBeVisible();
  await page.getByLabel('Compare up to').selectOption('30');
  const row=page.getByRole('row',{name:/Booking confirmed/});
  await row.locator('summary').click();
  expect(await page.locator('#lc-detail').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await row.getByRole('link').click();
  await expect(page.locator('#af-visit option:checked')).toHaveText(/^Weekend hours ·/);
  expect(writes).toEqual([]);
});

test('pages through Needs you in groups of three and keeps the chosen person across the server cursor', async ({page})=>{
  await page.setViewportSize({width:360,height:760});
  const {writes}=await fixture(page,false,true,'paged');
  await page.goto(`${HARNESS_URL}?automation=rules#today`);
  const queue=page.getByRole('region',{name:'Cases that need you'});
  const next=queue.getByRole('button',{name:/Show next cases/});
  for (let i=1;i<=8;i++) {
    await next.click();
    await expect(queue.getByText('Person '+(3*i+3),{exact:true})).toBeVisible({timeout:3000});
  }
  await queue.getByRole('button',{name:/Person 26/}).click();
  await page.evaluate(()=>{location.hash='automation';});
  await expect(queue.getByRole('button',{name:/Person 26/})).toHaveAttribute('aria-expanded','true');
  await queue.getByRole('button',{name:'Previous cases'}).click();
  await expect(queue.getByText('Person 24',{exact:true})).toBeVisible();
  expect(writes).toEqual([]);
});

test('a review keeps the selected case on Back and keeps a successful send visible if the list cannot refresh',async({page})=>{
  const {interruptNext,writes}=await fixture(page,false,true,'paged');
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await press('Live cases');
  await page.locator('#lc-picker').selectOption('slot');
  await press('Review other times');
  await press('Back');
  await expect(page.locator('#lc-picker')).toHaveValue('slot',{timeout:3000});
  await press('Review other times');
  interruptNext('ai_automation.cases.live');
  await press('Send reply');
  await expect(page.getByText(/Reply sent. Waiting for a choice/)).toBeVisible();
  await expect(page.getByText(/connection was interrupted/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Send reply'})).toHaveCount(0);
  await press('Refresh cases');
  await expect(page.locator('#lc-picker')).toBeVisible();
  await press('Check case history');
  await expect(page.locator('#af-visit option:checked')).toHaveText('Maya R.');
  expect(writes.map(w=>w.method)).toEqual(['ai_automation.case.offer']);
});

test('an interrupted version read never downgrades a paired rule to an unguarded write',async({page})=>{
  const {interruptNext,writes}=await fixture(page,false,true,false,true);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/flow/dishes/dsh_mail`);
  const press=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  interruptNext('ai_automation.playbook.versions');
  await press('Make it better');
  await expect(page.getByText(/could not check.*version/i)).toBeVisible({timeout:3000});
  await expect(page.getByRole('button',{name:'Review and apply'})).toHaveCount(0);
  await press('Refresh rules');
  await press('Review and apply');
  await press('Apply rule');
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({method:'dishes.update',args:{expected_playbook:{version:'v2',draft:null}}});
});
