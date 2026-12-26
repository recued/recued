import { describe, expect, it } from 'vitest';
import { newDishAiAutomation, newSupportCaseLife, type Dish, type EventTrigger } from '@recued/contracts';
import { validateRecipe } from '@recued/recipes';
import { noticeRecipe, pauseChange } from '../flow-changes.js';
import { gridDiff, gridEdit, simulateCell } from '../flow-preview.js';
import { caseFlow } from '../flow-case-history.js';
import { aiPlan } from '../flow-ai-plan.js';
import { caseStarts, offersCaseSteps } from '../flow-case-options.js';
import type { FlowCall, FlowSource } from '../flow-model.js';
import { recordedOutcome, ruleActivity } from '../flow-run-history.js';
import { plannedFlow } from '../flow-plan.js';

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
