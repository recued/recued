import { describe, expect, it } from 'vitest';
import { RpcError, newDishAiAutomation, newSupportCaseLife, type AutomationConflict, type Dish, type EventTrigger, type RecipeDefinition } from '@recued/contracts';
import { validateRecipe } from '@recued/recipes';
import { noticeRecipe, pauseChange } from '../flow-changes.js';
import { gridDiff, gridEdit, simulateCell } from '../flow-preview.js';
import { caseFlow } from '../flow-case-history.js';
import { aiPlan } from '../flow-ai-plan.js';
import { caseStarts, offersCaseSteps } from '../flow-case-options.js';
import { flowDiagram } from '../flow-diagram.js';
import { readFlowSource, type FlowCall, type FlowSource } from '../flow-model.js';
import { recordedOutcome, ruleActivity, runFlow } from '../flow-run-history.js';
import { plannedFlow } from '../flow-plan.js';
import { flowTimer } from '../flow-starts.js';

const dish = (name: string): Dish => ({
  dish_id: `dsh_${name}`, recipe_id: name, publisher_id: 'recued-core', name,
  is_default: true, config_overlay: {}, enabled: true, created_at: 1,
});
const orders = dish('orders');
const receipts = dish('receipts');
const rule = (id: string, pattern: string, target: Dish): EventTrigger => ({
  pattern, trigger_id: id, recipe_id: target.recipe_id, dish_id: target.dish_id, origin: 'recipe',
  publisher_id: target.publisher_id, enabled: true, created_at: 1, last_fired_at: null, last_error: null,
});
const source: FlowSource = {
  target: { section: 'dishes', id: orders.dish_id }, dish: orders, name: orders.name, recipeId: orders.recipe_id,
  dishes: [orders, receipts], enabled: true, schedules: [], triggers: [], timers: [], warnings: [],
};

describe('Automation flow', () => {
  it('separates item failures from runtime status and never invents counts on legacy runs', () => {
    const tally = { steps_run: 16, steps_skipped: 0, items_total: 3, items_failed: 3 };
    expect(recordedOutcome('succeeded', tally)).toMatchObject({ title: 'All items failed', tone: 'stop' });
    expect(recordedOutcome('succeeded', { ...tally, items_failed: 1 })).toMatchObject({
      title: 'Partial result', items: '1 of 3 items failed.',
    });
    expect(recordedOutcome('succeeded', { ...tally, items_failed: 0 }).items).toContain('No item errors');
    expect(recordedOutcome('succeeded', { ...tally, items_failed: 4 })).toEqual(recordedOutcome('succeeded'));
    expect(recordedOutcome('succeeded').items).toContain('not recorded');
    expect(recordedOutcome('awaiting_approval', tally).title).toBe('Waiting for approval');
    expect(recordedOutcome('failed', tally).title).toBe('Failed');
  });

  it('says in words what a run changed and what it did without asking', async () => {
    const call = (async () => ({ run: {
      audit: { run_id: 'r1', recipe_id: orders.recipe_id, status: 'succeeded', started_at: 1 },
      gateway: { per_call_trace: [] }, approvals: { checkpoints: [] },
      made_or_changed: [{ action: 'changed', operation_id: 'acme/shop-orders.order.void' }],
      preapproved: [{ op: 'mail-send' }, { op: 'something_else' }],
    } })) as unknown as FlowCall;
    const { steps } = await runFlow(call, source, { run_id: 'r1' });
    expect(steps.at(-1)!.facts).toEqual(expect.arrayContaining([
      'Changed · Void order · Shop Orders', 'Pre-approved · Send an email', 'Pre-approved · Something else',
    ]));
  });

  it('names each call of a run by what it does, an older one by its technical name', async () => {
    const made = { decision: 'allowed', verdict: 'succeeded', ingredient: 'books' };
    const call = (async () => ({ run: {
      audit: { run_id: 'r1', recipe_id: orders.recipe_id, status: 'succeeded', started_at: 1 }, approvals: { checkpoints: [] },
      gateway: { per_call_trace: [{ ...made, tool: 'books', operation: 'invoice.void', does: 'Void invoice · Books', dispatched_at: 2 },
        { ...made, tool: 'fetch_old_order', dispatched_at: 3 }] },
    } })) as unknown as FlowCall;
    const { steps } = await runFlow(call, source, { run_id: 'r1' });
    expect(steps.slice(1, 3).map(({ title, facts }) => [title, facts![0]])).toEqual([
      ['Void invoice · Books', 'books / invoice.void'], ['Fetch old order', 'books'],
    ]);
  });

  it('sends the owner from a rule without a linked run to the runs of its workflow', () => {
    const trigger = { ...rule('new-order', 'orders.created', orders), last_fired_at: 5 };
    const logs = (from: FlowSource) => ruleActivity(from).steps[0]!.links!.find(link => link.label === 'Open Logs')!.href;
    const started: FlowSource = { ...source, target: { section: 'triggers', id: trigger.trigger_id }, triggers: [trigger] };
    expect(logs(started)).toBe('#logs/recipe/orders');
    expect(logs({ ...started, recipeId: undefined })).toBe('#logs');
  });

  it('requires a matching server review and checks that each start actually followed the dish switch', async () => {
    const trigger = rule('new-order', 'orders.created', orders);
    const reviewed = { action: 'pause', dish_id: orders.dish_id, revision: 'before', triggers: [trigger], schedules: [], resume_at: {} };
    let review: typeof reviewed | undefined;
    const writes: unknown[] = [];
    const call = (async (method: string, request: unknown) => {
      if (method === 'dishes.list') return { dishes: [{ ...orders, enabled: writes.length === 0 }], review,
        automation_limits: { booking_days: true } };
      writes.push(request);
      return { dish: { ...orders, enabled: false } };
    }) as FlowCall;

    await expect(pauseChange(call, source)).rejects.toThrow(/verify the starts/);
    review = { ...reviewed, dish_id: receipts.dish_id };
    await expect(pauseChange(call, source)).rejects.toThrow(/verify the starts/);
    expect(writes).toEqual([]);

    review = reviewed;
    const change = await pauseChange(call, source);
    // The dish changed, but the trigger is still on.
    await expect(change.apply()).rejects.toThrow(/saved.*current starts/);
    expect(writes).toEqual([{ dish_id: orders.dish_id, enabled: false, expected_starts_revision: 'before' }]);
  });

  it('pauses and resumes on a server before 26.12.26, which gives no review, and says when it did not follow', async () => {
    const writes: unknown[] = [];
    let enabled = true;
    let follows = true;
    const call = (async (method: string, request: { enabled: boolean }) => {
      if (method === 'dishes.list') return { dishes: [{ ...orders, enabled }] };
      writes.push(request);
      if (follows) enabled = request.enabled;
      return { dish: { ...orders, enabled } };
    }) as FlowCall;
    expect(await (await pauseChange(call, source)).apply()).toBe('Paused.');
    follows = false;
    const resume = await pauseChange(call, { ...source, dish: { ...orders, enabled: false }, enabled: false });
    await expect(resume.apply()).rejects.toThrow(/saved.*current starts/);
    expect(writes).toEqual([{ dish_id: orders.dish_id, enabled: false }, { dish_id: orders.dish_id, enabled: true }]);
  });

  it('offers the steps of a case only where the server starts them', () => {
    const mail: FlowSource = { ...source, recipe: { metadata: { ai_automation: { version: 1 } } } as never,
      dish: { ...orders, ai_automation: { ...newDishAiAutomation(), case_alerts: [{ on: 'no_reply', minutes: 2880 }] } } };
    const older = caseStarts(mail);
    const today = caseStarts({ ...mail, limits: { booking_days: true, draft_only: true } });
    expect(older).toEqual([]);
    expect(offersCaseSteps(mail)).toBe(false);
    expect(today).toContain('handed_over');
    expect(today).toContain('no_reply');
  });

  it('makes valid inert local follow-ups with a setting for the user’s text and no embedded trigger', () => {
    for (const delay of [0, 30]) {
      const recipe = noticeRecipe('flow-62efb8e7-334d-4032-87bf-d590e1f0018f', delay);
      const result = validateRecipe(recipe);
      expect(result.issues.filter(issue => issue.severity === 'error')).toEqual([]);
      expect(recipe.event_triggers).toBeUndefined();
      const write = recipe.steps.find(step => 'op' in step);
      expect(write).toMatchObject({ op: delay ? 'core.reminder.create' : 'core.notification.send',
        args: { text: '{{config.message}}' } });
    }
  });

  it('changes just the requested cell and applies the real rehearsal cap and reply limit to samples', () => {
    const old = { preset: 'balanced', notify_first: { wait_minutes: 25 } } as const;
    const grid = gridEdit(old, 'custom', 'normal', 4, 'auto');
    expect(grid.notify_first).toEqual(old.notify_first);
    expect(gridDiff(old, grid)).toHaveLength(1);
    const settings = { ...newDishAiAutomation(), grid };
    expect(simulateCell(settings, 'normal', 4, true).action).toBe('ask');
    const active = { ...settings, auto: { on_at: 10 } };
    expect(simulateCell(active, 'normal', 4, true).action).toBe('run');
    expect(simulateCell(active, 'normal', 4, false).action).toBe('ask');
  });

  it('follows enabled matching results and ends a cycle with a link to the earlier automation', () => {
    const result = rule('success', 'run.orders.*.*', receipts);
    const { steps } = plannedFlow({ ...source, triggers: [
      { ...result, filter: { 'record.outcome': 'completed' } },
      { ...result, trigger_id: 'inactive', enabled: false },
      rule('return', 'run.receipts.dsh_receipts.failed', orders),
      rule('unrelated', 'run.orders.dsh_elsewhere.completed', receipts),
    ] });
    expect(steps.at(-1)?.paths).toMatchObject([{
      title: 'receipts', tag: 'On success', paths: [{ title: 'orders', tag: 'On failure' }],
    }]);
    const back = steps.at(-1)?.paths?.[0]?.paths?.[0];
    expect(back?.paths).toBeUndefined();
    expect(back?.links?.[0]?.href).toBe('#automation/flow/triggers/return');
  });

  it('keeps public replies under review and store orders read-only even with Auto enabled', () => {
    const settings = { ...newDishAiAutomation(), auto: { on_at: 1 }, model_source_id: 'slot_1' as const };
    for (const works of ['discord', 'comments'] as const) {
      const post = aiPlan(source, settings, works).at(-1);
      expect(post?.title).toBe('Ask before posting');
      expect(post?.paths?.map(choice => choice.title)).toEqual(['Approve', 'Edit in Chat', 'Decline']);
    }
    const orders = aiPlan(source, settings, 'store_orders').at(-1);
    expect(orders?.text).toContain('cannot change an order or contact the customer');
    expect(orders?.paths).toBeUndefined();
  });

  it('shows that a newsletter or a receipt is left alone, whichever job the automation is set to', () => {
    const alone = (playbook: 'support' | 'sales' | 'booking' | 'per_case') =>
      aiPlan(source, { ...newDishAiAutomation(), playbook }, 'mail')
        .flatMap(step => step.paths ?? []).find(path => path.title === 'No answer needed');
    for (const playbook of ['support', 'sales', 'booking'] as const) {
      expect(alone(playbook), playbook).toMatchObject({ text: 'Leave a newsletter or a receipt alone.', tone: 'stop' });
    }
    expect(alone('per_case')?.text).toBe('Leave the message alone.');
  });

  it('distinguishes a timed release from owner approval even when the saved grid is unavailable', () => {
    const action = { action_id: 'a1', tool_name: 'case.reply', turn_id: 't', decision: 'ask',
      hold_run_id: 'held', decided_at: 10 } as const;
    const current = { case_id: 'c', automation_id: 'd', chat_session_id: null, rank: 'normal',
      created_at: 1, updated_at: 10, life: newSupportCaseLife() } as const;
    const held = caseFlow({ current: { ...current, waiting: [{ hold_run_id: 'held', state: 'waiting', goes_at: 20 }] },
      pending: 0, events: [{ at: 10, position: 2, kind: 'action', action }] });
    expect(held.steps.at(-1)?.title).toBe('Timed action');
    expect(held.steps.flatMap(step => step.links ?? []).map(link => link.href)).not.toContain('#approvals');
    const sent = { ...action, outcome: 'went', settled_at: 20 } as const;
    const finished = caseFlow({ current: { ...current, updated_at: 20 }, pending: 0, events: [
      { at: 20, position: 3, kind: 'outcome', action: sent }, { at: 10, position: 2, kind: 'action', action: sent },
    ] });
    expect(finished.steps[1]).toMatchObject({ at: 10, text: 'Held for notice' });
    expect(finished.steps[2]).toMatchObject({ at: 20, tag: 'Result' });
  });

  it('shows only the available permission paths and marks a paused automation', () => {
    const settings = { ...newDishAiAutomation(), model_source_id: 'slot_1' as const };
    const choices = (on: boolean) => aiPlan(source, { ...settings, ...(on && { auto: { on_at: 1 } }) }, 'mail')
      .flatMap(step => step.paths?.map(path => path.title) ?? []);
    expect(choices(false)).toContain('Ask you');
    expect(choices(false)).not.toContain('Act if allowed');
    expect(choices(true)).toContain('Act if allowed');
    expect(plannedFlow({ ...source, enabled: false }).warnings.join(' ')).toMatch(/paused/i);
  });
});

describe('D-432 — another automation in the way, on the step it is about', () => {
  const recipe = { recipe_id: 'orders', version: 1, metadata: { name: 'Orders', author: 'me', description: '' }, variables: {},
    prefetch_steps: [{ id: 'look', op: 'acme.crm.deal.read', args: {} }],
    steps: [{ id: 'set_stage', op: 'acme.crm.deal.update', args: {} }, ...Array.from({ length: 12 }, (_, at) => ({ id: `more_${at}`, op: 'acme.crm.deal.read', args: {} }))],
    output: { sections: [] } } as unknown as RecipeDefinition;
  const other = { dish_id: receipts.dish_id, name: 'Receipts <1>' };
  const conflict = (text: string, more: Partial<AutomationConflict> = {}): AutomationConflict => ({ kind: 'same_field', text, others: [other], ...more });
  const planned = (conflicts: AutomationConflict[], more: Partial<FlowSource> = {}) => plannedFlow({ ...source, recipe, conflicts, ...more });
  const met = (flow: ReturnType<typeof plannedFlow>) => flow.steps.flatMap(({ title, meets }) => (meets ?? []).map(({ text }) => [title, text]));

  it('stands on its own step, with the way to the other; what starts it, and a step not shown, on the start', () => {
    const flow = planned([conflict('sets the stage', { step_id: 'set_stage' }), conflict('reads it', { step_id: 'look' }), conflict('takes emails first'), conflict('gone', { step_id: 'no_such_step' })]);
    const start = flow.steps[0]!.title;
    expect(met(flow)).toEqual([[start, 'takes emails first'], [start, 'gone'], ['Look', 'reads it'], ['Set stage', 'sets the stage']]);
    expect(flow.steps.find(({ title }) => title === 'Set stage')!.meets![0]!.links).toEqual([{ label: 'View “Receipts <1>”', href: `#automation/flow/dishes/${receipts.dish_id}` }]);
    expect(met(planned([]))).toEqual([]);
  });

  it('is drawn on the step, the rest counted, and opens the group it is in', () => {
    const drawn = (conflicts: AutomationConflict[]) => flowDiagram(planned(conflicts), false, () => '', true).html;
    const html = drawn([conflict('A <b> also sets it', { step_id: 'set_stage' }), conflict('C too', { step_id: 'set_stage' }), conflict('D too', { step_id: 'set_stage' })]);
    expect(html).toContain('<span class="af-meets">A &lt;b&gt; also sets it <b>2 more</b></span>');
    expect(html).not.toContain('C too');
    expect(html.match(/<details class="af-group"( open)?>/gu)).toEqual(['<details class="af-group" open>', '<details class="af-group">']);
    expect(drawn([]).match(/<details class="af-group"( open)?>/gu)).toEqual(['<details class="af-group">', '<details class="af-group">']);
    expect(drawn([])).not.toContain('af-meets');
  });

  it('stands on a check the timer makes before it starts a run', () => {
    const checked = { ...recipe, trigger_steps: [{ id: 'is_new', op: 'acme.crm.deal.read', args: {} }] } as unknown as RecipeDefinition;
    const timers = [{ dish_id: orders.dish_id, recipe_id: orders.recipe_id }] as unknown as FlowSource['timers'];
    const gate = planned([conflict('moves it away', { step_id: 'is_new' })], { recipe: checked, timers }).steps.find(({ paths }) => paths?.some(({ meets }) => meets));
    expect(gate!.paths!.map(({ title, meets }) => [title, meets?.map(({ text }) => text)])).toEqual([['Is new', ['moves it away']]]);
  });

  it('is told in full in the step\'s details, each with its links', () => {
    const inspector = { innerHTML: '', hidden: false, scrollTop: 0 };
    const button = { setAttribute: () => undefined, closest: () => null };
    const host = { clientWidth: 1200, querySelector: (selector: string) => (selector === '#af-inspect' ? inspector : selector === '[data-step="2"]' ? button : null) } as unknown as HTMLElement;
    const flow = planned([conflict('A <b> also sets it', { step_id: 'set_stage' }), conflict('C too', { step_id: 'set_stage' })]);
    expect(flow.steps[2]!.title).toBe('Set stage');
    flowDiagram(flow, false, () => '', true).select(host, 2);
    const link = `<div class="af-links"><a href="#automation/flow/dishes/${receipts.dish_id}"`;
    expect(inspector.innerHTML).toContain('<section class="af-meeting" aria-label="Another automation">');
    expect(inspector.innerHTML).toContain('<p class="af-meets">A &lt;b&gt; also sets it</p>');
    expect(inspector.innerHTML).toContain('<p class="af-meets">C too</p>');
    expect(inspector.innerHTML.split(link)).toHaveLength(3);
    expect(inspector.innerHTML).toContain('View “Receipts &lt;1&gt;”');
  });

  it('leaves those an AI automation holds back to its Related automations', () => {
    const ai: Dish = { ...orders, ai_automation: { ...newDishAiAutomation(), switched_over: true } };
    const both = [conflict('starts on new emails too', { kind: 'goes_first' }), conflict('answers them too', { kind: 'same_person' })];
    expect(met(planned(both, { dish: ai })).map(([, text]) => text)).toEqual(['answers them too']);
    expect(met(planned(both)).map(([, text]) => text)).toEqual(['starts on new emails too', 'answers them too']);
  });

  it('is asked for with the page; a server that cannot tell says nothing, a failure is said', async () => {
    const read = async (conflicts: () => unknown) => {
      const asked: unknown[] = [];
      const call = (async (method: string, args: unknown) => {
        switch (method) {
          case 'dishes.list': return { dishes: [orders] };
          case 'triggers.list': return { triggers: [] };
          case 'schedules.list': return { schedules: [] };
          case 'auto_run.list': return { entries: [] };
          case 'recipe.get': return { recipe: { recipe } };
          case 'dishes.conflicts': asked.push(args); return conflicts();
          default: throw new RpcError('unknown_method', method);
        }
      }) as FlowCall;
      return { asked, source: await readFlowSource({ section: 'dishes', id: orders.dish_id }, call) };
    };
    const line = conflict('sets the stage', { step_id: 'set_stage' });
    const told = await read(() => ({ automations: [{ dish_id: orders.dish_id, name: 'orders', conflicts: [line] }] }));
    expect(told.asked).toEqual([{ dish_id: orders.dish_id }]);
    expect(told.source!.conflicts).toEqual([line]);
    const warned = (warnings: readonly string[]) => warnings.filter((text) => text.includes('another automation'));
    for (const refused of [new RpcError('unknown_method', 'Unknown rpc method: dishes.conflicts'), new RpcError('not_configured', 'This server cannot compare automations.')]) {
      const older = await read(() => { throw refused; });
      expect(older.source!.conflicts).toBeUndefined();
      expect(warned(older.source!.warnings)).toEqual([]);
    }
    expect(warned((await read(() => { throw new Error('busy'); })).source!.warnings)).toEqual(['Could not check whether another automation works on the same things. Refresh to try again.']);
  });
});

describe('a timer that runs once a day', () => {
  it('ran today: its next run is tomorrow', async () => {
    const at = (day: string, clock: string): number => Date.parse(`2026-10-${day}T${clock}:00-07:00`);
    const daily = { recipe_id: orders.recipe_id, metadata: { name: 'Orders' }, auto_run: { interval_ms: 3_600_000 }, steps: [],
      trigger_steps: [{ id: 'morning', op: 'core.watch.time', args: { start_hour: 8, end_hour: 10, once_a_day: true } }] };
    const timer = { recipe_id: orders.recipe_id, dish_id: orders.dish_id, recipe_name: 'Orders', enabled: true, auto_disabled: false,
      interval_ms: 3_600_000, next_run_at: at('05', '09:20'), consecutive_failures: 0 } as unknown as FlowSource['timers'][number];
    const next = async (last_runs?: object): Promise<number | null> => {
      const answers: Record<string, unknown> = { 'dishes.list': { dishes: [orders], ...(last_runs && { last_runs }) },
        'triggers.list': { triggers: [] }, 'schedules.list': { schedules: [] }, 'auto_run.list': { entries: [timer] }, 'recipe.get': { recipe: { recipe: daily } } };
      const call = (async (method: string) => {
        if (!(method in answers)) throw new RpcError('unknown_method', method);
        return answers[method];
      }) as FlowCall;
      return flowTimer((await readFlowSource({ section: 'dishes', id: orders.dish_id }, call, 'America/Los_Angeles'))!, timer).at;
    };
    expect(await next()).toBe(at('05', '09:20'));
    expect(await next({ [orders.dish_id]: { run_id: 'r1', started_at: at('05', '08:20'), commit_status: 'succeeded' } })).toBe(at('06', '08:20'));
  });
});
