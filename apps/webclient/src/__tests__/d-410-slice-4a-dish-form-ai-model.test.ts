/** D-410 slice 4a, part 2 — switching on a recipe that declares an AI automation asks where its AI runs
 *  (`recipes/dish-form.ts`; ruling 14), and the dish is made on the model chosen.
 *
 *  As `d-320-dish-connection-line.test.ts` does, the shared settings form is stood in for: what the dish form hands it,
 *  and what it makes of the owner's answer, are the dish form's. The form's own refusal while nothing is chosen is
 *  `packages/ui-shared/src/__tests__/config-editor-overlay.test.ts`'s. */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DishListRow, ServerRecipeListEntry } from '@recued/contracts';

import type { AiAutomationModelChoice } from '../automation/ai-automation-line.js';

type OverlayOptions = {
  aiModel?: { choices: ReadonlyArray<{ value: string; label: string; goesTo: string }>; note: string; empty: string };
  aiPlaybook?: {
    picks: ReadonlyArray<{ value: string; label: string; does: string }>;
    start: string;
    leadPicks: readonly string[];
    leadNeeds: ReadonlyArray<{ value: string; label: string; ticked: boolean }>;
    leadNote: string;
    leadCrm?: ReadonlyArray<{
      value: string; label: string; note: string; emails?: { question: string; note: string; missing: string };
    }>;
    discount?: {
      read: (typed: string) => { limit: number | undefined } | null;
      note: (limit: number | undefined) => string;
      invalid: string;
    };
  };
  onConfirm: (config: Record<string, unknown>, extras: Record<string, unknown>) => void | Promise<void>;
};

const captured: OverlayOptions[] = [];
vi.mock('@recued/ui-shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@recued/ui-shared')>();
  return {
    ...actual,
    wireConfigEditorOverlay: (opts: OverlayOptions) => {
      captured.push(opts);
      return { element: {} as HTMLElement, hasInFlightWork: () => false, destroy: () => undefined };
    },
  };
});

const { openDishForm } = await import('../recipes/dish-form.js');

const MODELS: AiAutomationModelChoice[] = [
  { id: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
  { id: 'free_pool', label: 'Free pool', goesTo: "Customers' emails go to whichever free provider in your pool answers." },
];

const recipe = (declares: boolean, comments: boolean | 'discord' = false) => ({
  recipe_id: 'support-desk',
  publisher_id: 'recued-core',
  recipe: {
    recipe_id: 'support-desk',
    metadata: { name: 'Support desk', ...(declares ? { ai_automation: comments ? { version: 2, works: comments === 'discord' ? 'discord' : 'comments' } : { version: 1 } } : {}) },
    variables: {},
    steps: [],
  },
}) as unknown as ServerRecipeListEntry;

const dish = (over: Partial<DishListRow> = {}): DishListRow => ({
  dish_id: 'dsh_desk', recipe_id: 'support-desk', publisher_id: 'recued-core', name: '', is_default: true,
  config_overlay: {}, enabled: true, created_at: 1, ...over,
});

const open = (args: {
  mode: 'switch-on' | 'add' | 'save-settings' | 'settings';
  declares?: boolean;
  comments?: boolean | 'discord';
  models?: ReadonlyArray<AiAutomationModelChoice>;
}) => {
  const create = vi.fn(async (_args: Record<string, unknown>) => ({ dish: dish() }));
  const update = vi.fn(async (_args: Record<string, unknown>) => ({ dish: dish() }));
  const existing = args.mode === 'switch-on' || args.mode === 'save-settings' ? [] : [dish()];
  openDishForm({
    document: {} as Document,
    mode: args.mode,
    entry: recipe(args.declares ?? true, args.comments),
    dishes: existing,
    ...(args.mode === 'settings' ? { dish: dish() } : {}),
    start: {},
    callers: { create, update },
    ...(args.models !== undefined ? { aiModels: args.models } : {}),
    onClose: () => undefined,
  });
  return { create, update, options: captured.at(-1)! };
};

beforeEach(() => {
  captured.length = 0;
});

describe('D-410 slice 4a — switching on an AI automation asks where its AI runs (ruling 14)', () => {
  it('asks it with each choice saying where customers\' emails go, nothing chosen for the owner', () => {
    const { options } = open({ mode: 'switch-on', models: MODELS });
    expect(options.aiModel?.choices).toEqual([
      { value: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
      { value: 'free_pool', label: 'Free pool', goesTo: "Customers' emails go to whichever free provider in your pool answers." },
    ]);
    expect(options.aiModel?.note).toContain('Recued hides their email addresses, links and what it has on file');
  });

  it('chooses a model for public comments without offering mail playbooks or keeping mail settings', async () => {
    const { options, create } = open({ mode: 'switch-on', comments: true, models: MODELS });
    expect(options.aiPlaybook).toBeUndefined();
    expect(options.aiModel?.note).toContain('approve each public reply');
    expect(JSON.stringify(options.aiModel)).not.toContain('email');
    await options.onConfirm({}, { ai_model: 'slot_1', playbook: 'sales' });
    expect(create.mock.calls[0]![0].ai_automation).toEqual({
      switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
    });
  });

  it('saves a Discord model without granting background reads of the channel', async () => {
    const { options, create } = open({ mode: 'switch-on', comments: 'discord', models: MODELS });
    expect(options.aiPlaybook).toBeUndefined();
    expect(options.aiModel?.note).toContain('confirm the channel');
    await options.onConfirm({ channel_id: '1397654321012345678' }, { ai_model: 'slot_1' });
    expect(create.mock.calls[0]![0].ai_automation).toEqual({
      switched_over: false, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
    });
  });

  it('makes the dish switched over, on the default preset, on the model chosen', async () => {
    for (const mode of ['switch-on', 'add', 'save-settings'] as const) {
      const { options, create } = open({ mode, models: MODELS });
      await options.onConfirm({}, { ai_model: 'free_pool', ...(mode === 'add' ? { name: 'Second desk' } : {}) });
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0]![0]).toMatchObject({
        recipe_id: 'support-desk',
        ai_automation: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool' },
      });
    }
  });

  it('with no model set up it says so and asks nothing: the dish is made with none, and hands no email to an AI', async () => {
    const { options, create } = open({ mode: 'switch-on', models: [] });
    expect(options.aiModel?.choices).toEqual([]);
    expect(options.aiModel?.empty).toContain('it hands no email to an AI until you set one up in AI models');
    await options.onConfirm({}, {});
    expect(create.mock.calls[0]![0]).not.toHaveProperty('ai_automation');
  });

  it('an answer that names no model sends none', async () => {
    const { options, create } = open({ mode: 'switch-on', models: MODELS });
    await options.onConfirm({}, { ai_model: 'local_ai' });
    expect(create.mock.calls[0]![0]).not.toHaveProperty('ai_automation');
  });

  it('asks nothing for a recipe that declares none, in a dish\'s Settings, or when the host could not read the models', async () => {
    expect(open({ mode: 'switch-on', declares: false, models: MODELS }).options.aiModel).toBeUndefined();
    expect(open({ mode: 'settings', models: MODELS }).options.aiModel).toBeUndefined();
    const { options, create } = open({ mode: 'switch-on' });
    expect(options.aiModel).toBeUndefined();
    await options.onConfirm({}, { ai_model: 'slot_1' });
    expect(create.mock.calls[0]![0]).not.toHaveProperty('ai_automation');
  });
});

describe('D-410 part 5a — switching on an AI automation asks what it answers (§7.4)', () => {
  it('asks it beside where its AI runs, on Support, each pick saying what it does, the recommended readings ticked', () => {
    const { options } = open({ mode: 'switch-on', models: MODELS });
    expect(options.aiPlaybook?.start).toBe('support');
    expect(options.aiPlaybook?.picks.map((pick) => [pick.value, pick.label])).toEqual([
      ['support', 'Support'], ['sales', 'Sales'], ['booking', 'Booking'], ['per_case', 'Both: its AI picks for each email'],
    ]);
    expect(options.aiPlaybook?.picks[0]?.does).toBe('Each case is support: a problem with something, a bill, a refund,'
      + ' or how to use something. A newsletter or a receipt with nothing to answer is closed without a reply, unless it'
      + ' matters more.');
    expect(options.aiPlaybook?.leadPicks).toEqual(['sales', 'per_case']);
    expect(options.aiPlaybook?.leadNeeds).toEqual([
      { value: 'need', label: 'What they want', ticked: true },
      { value: 'scope', label: 'How many or how much', ticked: true },
      { value: 'timeframe', label: 'When they want it', ticked: false },
      { value: 'budget', label: 'Their budget', ticked: false },
    ]);
    expect(options.aiPlaybook?.leadNote).toContain('from email that passed its sender check');
    // With no model set up, it is still asked: the pick holds once one is.
    expect(open({ mode: 'switch-on', models: [] }).options.aiPlaybook?.start).toBe('support');
  });

  it('sends only what is not the default: a pick other than Support, readings other than the recommended', async () => {
    const made = async (extras: Record<string, unknown>) => {
      const { options, create } = open({ mode: 'switch-on', models: MODELS });
      await options.onConfirm({}, { ai_model: 'slot_1', ...extras });
      return create.mock.calls[0]![0] as { ai_automation?: Record<string, unknown> };
    };
    const BASE = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' };
    expect((await made({ playbook: 'support' })).ai_automation).toEqual(BASE);
    expect((await made({ playbook: 'sales', lead_needs: ['need', 'scope'] })).ai_automation).toEqual({ ...BASE, playbook: 'sales' });
    expect((await made({ playbook: 'per_case', lead_needs: ['budget', 'need'] })).ai_automation)
      .toEqual({ ...BASE, playbook: 'per_case', sales: { required: ['need', 'budget'] } });
    // An answer that names no pick, or no reading it knows, sends none.
    expect((await made({ playbook: 'triage', lead_needs: ['budget'] })).ai_automation).toEqual(BASE);
    expect((await made({ playbook: 'sales', lead_needs: ['off_terms'] })).ai_automation).toEqual({ ...BASE, playbook: 'sales' });
  });

  it('with no model chosen, a pick other than Support still makes its settings; Support makes none', async () => {
    const { options, create } = open({ mode: 'switch-on', models: [] });
    await options.onConfirm({}, { playbook: 'sales', lead_needs: ['timeframe'] });
    expect(create.mock.calls[0]![0]).toMatchObject({
      ai_automation: { switched_over: true, grid: { preset: 'balanced' }, playbook: 'sales', sales: { required: ['timeframe'] } },
    });
    expect((create.mock.calls[0]![0] as { ai_automation: Record<string, unknown> }).ai_automation).not.toHaveProperty('model_source_id');
    const support = open({ mode: 'switch-on', models: [] });
    await support.options.onConfirm({}, { playbook: 'support' });
    expect(support.create.mock.calls[0]![0]).not.toHaveProperty('ai_automation');
  });

  it('asks nothing where it asks no model: a recipe that declares none, a dish\'s Settings, models not read', () => {
    expect(open({ mode: 'switch-on', declares: false, models: MODELS }).options.aiPlaybook).toBeUndefined();
    expect(open({ mode: 'settings', models: MODELS }).options.aiPlaybook).toBeUndefined();
    expect(open({ mode: 'switch-on' }).options.aiPlaybook).toBeUndefined();
  });
});

describe('D-410 part 5b — switching on an AI automation asks where its leads go and the largest discount it offers', () => {
  const ZOHO = 'recued-core/zoho-crm-sales.lead.create';

  it('asks them as the Automation page does: a task in Recued to start with, each CRM with its question; no discount', () => {
    const playbook = open({ mode: 'switch-on', models: MODELS }).options.aiPlaybook!;
    expect(playbook.leadCrm?.map((place) => [place.value, place.label, place.emails?.question])).toEqual([
      ['', 'A task in Recued', undefined],
      ['recued-core/close.lead.create', 'A lead in Close', 'Does Close email new leads?'],
      [ZOHO, 'A lead in Zoho CRM', 'Does Zoho CRM email new leads?'],
      ['recued-core/pipedrive.person.create', 'A contact in Pipedrive', 'Does Pipedrive email new contacts?'],
    ]);
    expect(playbook.leadCrm?.[0]?.note).toBe('Create the lead makes a task in Recued, one per person: their later'
      + ' conversations join it while it is open.');
    expect(playbook.leadCrm?.[2]?.note).toContain('Create the lead makes a lead in Zoho CRM on your Zoho CRM connection');
    expect(playbook.leadCrm?.[2]?.emails).toEqual({
      question: 'Does Zoho CRM email new leads?',
      note: "With a yes, each lead's ask tells you Zoho CRM will email the person when you create the lead.",
      missing: 'Say whether Zoho CRM emails new leads.',
    });
    // Each in its own CRM's words: Pipedrive's makes a contact.
    expect(playbook.leadCrm?.[3]?.emails?.missing).toBe('Say whether Pipedrive emails new contacts.');
    expect(playbook.discount?.note(undefined)).toBe('None: a discount a customer asks for is off your listed terms, so'
      + ' their case is handed to you.');
    expect(playbook.discount?.note(10)).toContain('Its AI may offer up to 10% off your listed prices');
    expect(playbook.discount?.read('12,5 %')).toEqual({ limit: 12.5 });
    expect(playbook.discount?.read('')).toEqual({ limit: undefined });
    expect(playbook.discount?.read('100')).toBeNull();
    expect(playbook.discount?.invalid).toContain('above 0 and below 100');
  });

  it('sends a CRM with the owner\'s answer and a limit under a pick that lets a case be sales; neither under Support', async () => {
    const made = async (extras: Record<string, unknown>) => {
      const { options, create } = open({ mode: 'switch-on', models: MODELS });
      await options.onConfirm({}, { ai_model: 'slot_1', ...extras });
      return (create.mock.calls[0]![0] as { ai_automation?: Record<string, unknown> }).ai_automation;
    };
    const BASE = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' };
    const crm = { create: ZOHO, emails_new_leads: true };
    expect(await made({ playbook: 'sales', lead_needs: ['need', 'scope'], lead_crm: crm, discount_limit: 10 }))
      .toEqual({ ...BASE, playbook: 'sales', sales: { crm, discount_limit: 10 } });
    expect(await made({ playbook: 'per_case', lead_needs: ['need'], lead_crm: { ...crm, emails_new_leads: false } }))
      .toEqual({ ...BASE, playbook: 'per_case', sales: { required: ['need'], crm: { ...crm, emails_new_leads: false } } });
    expect(await made({ playbook: 'sales', lead_needs: ['need', 'scope'], discount_limit: 12.5 }))
      .toEqual({ ...BASE, playbook: 'sales', sales: { discount_limit: 12.5 } });
    // Support makes no lead: neither goes.
    expect(await made({ playbook: 'support', lead_crm: crm, discount_limit: 10 })).toEqual(BASE);
    // A CRM this app does not declare, one with no answer, and a limit that is not one, send none.
    expect(await made({
      playbook: 'sales', lead_needs: ['need', 'scope'], lead_crm: { create: 'acme/crm.lead.create', emails_new_leads: true },
      discount_limit: 100,
    })).toEqual({ ...BASE, playbook: 'sales' });
    expect(await made({ playbook: 'sales', lead_needs: ['need', 'scope'], lead_crm: { create: ZOHO } }))
      .toEqual({ ...BASE, playbook: 'sales' });
  });
});
