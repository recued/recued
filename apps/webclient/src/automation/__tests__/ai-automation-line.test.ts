/** D-410 slice 4a, part 2 — an AI automation's block on its dish's line (`ai-automation-line.ts`): where its AI may
 *  run, the change each control sends, what switching back reopens, and the block in each of its states. The page that
 *  holds it is `d-410-slice-4a-automation-line.test.ts`. */
import { describe, expect, it } from 'vitest';

import { AI_AUTOMATION_PER_CASE_BOOKING_DOES, parseDishAiAutomation, type DishAiAutomation, type TriggerPreapprovalView } from '@recued/contracts';
// D-410 slice 10, part 4 — when its Notify first cells tell the owner.
import { GRID_PRESETS } from '@recued/contracts';
import { e } from '@recued/ui-shared';
// D-410 slice 12b, its fourth part — its invoice reminders.
import { AI_AUTOMATION_GETTING_PAID_WORDS, aiAutomationPaymentReminderSample, type AiAutomationReminderMailboxes } from '@recued/contracts';

import {
  AI_AUTOMATION_ACTIONS,
  AI_AUTOMATION_ALIAS_NOTE,
  AI_AUTOMATION_ANSWERS_ATTR,
  AI_AUTOMATION_BOOKING_APP_ATTR,
  AI_AUTOMATION_BOOKING_NOTICE_ATTR,
  AI_AUTOMATION_BOOKING_TYPE_ATTR,
  AI_AUTOMATION_CASES_LINK_ATTR,
  AI_AUTOMATION_DISCOUNT_LIMIT_ATTR,
  AI_AUTOMATION_DISCOUNT_LIMIT_INVALID,
  AI_AUTOMATION_FOLLOWS_UP_ATTR,
  AI_AUTOMATION_HANDLES_ERRANDS_ATTR,
  AI_AUTOMATION_LEAD_CRM_ATTR,
  AI_AUTOMATION_LEAD_CRM_CHOICES,
  AI_AUTOMATION_LEAD_EMAILS_ATTR,
  AI_AUTOMATION_LEAD_NEED_ATTR,
  AI_AUTOMATION_LEAD_NEED_CHOICES,
  AI_AUTOMATION_LINE_STYLES,
  AI_AUTOMATION_LOG_LINK_ATTR,
  AI_AUTOMATION_MODEL_ATTR,
  AI_AUTOMATION_SETTINGS_LINK_ATTR,
  AI_AUTOMATION_PLAYBOOK_ATTR,
  AI_AUTOMATION_PLAYBOOK_CHOICES,
  AI_AUTOMATION_REMINDS_INVOICES_ATTR,
  aiAutomationDiscountNote,
  aiAutomationLeadCrmNote,
  aiAutomationLineState,
  aiAutomationModelChoices,
  aiAutomationPlaybookSettings,
  nextAiAutomation,
  preapprovalsOpened,
  readAiAutomationDiscountLimit,
  renderAiAutomationAnswers,
  renderAiAutomationLine,
  type AiAutomationLineView,
  type AiAutomationModelChoice,
} from '../ai-automation-line.js';

const KEY = { provider: 'anthropic', model: 'claude-fast', has_key: true, speed: 'fast' };

describe('D-410 slice 4a — where an AI automation\'s AI may run', () => {
  it('offers each key of the owner\'s that is set up, then the free pool, each saying where customers\' emails go', () => {
    const choices = aiAutomationModelChoices({
      slot_1: KEY,
      slot_2: { provider: 'openai', model: 'gpt-thinker', has_key: true, speed: 'thinking' },
      free_pool: [
        { id: 'gem', provider: 'google', enabled: true },
        { id: 'gq', provider: 'groq' },
        { id: 'home', provider: 'ollama', base_url: 'http://localhost:11434' },
        { id: 'off', provider: 'mistral', enabled: false },
      ],
    });
    expect(choices.map((choice) => [choice.id, choice.label])).toEqual([
      ['slot_1', 'Your key: Fast · anthropic'],
      ['slot_2', 'Your key: Thinking · openai'],
      ['free_pool', 'Free pool'],
    ]);
    expect(choices[0]!.goesTo).toBe("Customers' emails go to anthropic (claude-fast), on your own key.");
    // Every provider that may answer is named, a switched-off one is not; what each does with mail is said, and one
    // at the owner's own address is named with nothing to say.
    expect(choices[2]!.goesTo).toBe("Customers' emails go to whichever free provider in your pool answers"
      + ' (Google Gemini (free tier), groq, ollama).'
      + ' Google Gemini (free tier): trains on what it is sent, people may read it, its terms say not to send personal data.'
      + ' groq: its terms are not checked.');
  });

  it('offers nothing that is not set up: a key with no secret, no pool switched on, no settings at all', () => {
    expect(aiAutomationModelChoices(null)).toEqual([]);
    expect(aiAutomationModelChoices({
      slot_1: { provider: 'anthropic', model: 'claude-fast', has_key: false },
      free_pool: [{ id: 'gem', provider: 'google', enabled: false }],
    })).toEqual([]);
  });
});

describe('D-410 slice 4a — what each control sends: the whole setting, one field moved', () => {
  const current = {
    switched_over: true, grid: { preset: 'cautious' }, model_source_id: 'slot_1', important: ['@vip.example'],
    // A setting from a newer server goes back as it came.
    future_setting: { kept: true },
  } as unknown as DishAiAutomation;

  it('moves only what the control changes, keeping the rest as the server keeps it', () => {
    expect(nextAiAutomation(current, { kind: 'model', model: 'free_pool' }))
      .toEqual({ ...current, model_source_id: 'free_pool' });
    expect(nextAiAutomation(current, { kind: 'pause' })).toEqual({ ...current, paused: true });
    expect(nextAiAutomation({ ...current, paused: true }, { kind: 'resume' })).toEqual({ ...current, paused: false });
    expect(nextAiAutomation(current, { kind: 'switch-back' })).toEqual({ ...current, switched_over: false });
    expect(nextAiAutomation({ ...current, switched_over: false }, { kind: 'switch-over', model: 'slot_2' }))
      .toEqual({ ...current, model_source_id: 'slot_2' });
  });

  it('a dish made before its recipe declared support starts as a new dish does, on the default preset', () => {
    expect(nextAiAutomation(undefined, { kind: 'switch-over', model: 'slot_1' }))
      .toEqual({ switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' });
  });
});

describe('D-410 slice 4a — what switching back reopens (ruling 15)', () => {
  const view = (over: Partial<TriggerPreapprovalView>): TriggerPreapprovalView => ({
    id: 'tpa_1', trigger: { kind: 'event_trigger', trigger_id: 'trg_1' }, recipe_id: 'desk', recipe_sha256: 'h',
    writes: ['*'], max_per_run: 1, uses: 0, created_at: 1, state: 'live', recipe_name: 'Desk',
    write_labels: ['Send an email'], ai_steps: [], description: 'Sends an email without asking, once a run.',
    ...over,
  } as TriggerPreapprovalView);

  it('names each live pre-approval of the dish\'s recipe once, with whom it reaches when it says', () => {
    const lines = preapprovalsOpened([
      { kind: 'event_trigger', view: view({ reach: [{ label: 'Send an email', recipients: { sources: ['sender'], fixed: [] } }] as never }) },
      { kind: 'event_trigger', view: view({}) },
      { kind: 'schedule', view: view({ id: 'tpa_2', description: 'Adds a task without asking.' }) },
      { kind: 'schedule', view: view({ id: 'tpa_3', state: 'revoked' }) },
      { kind: 'schedule', view: view({ id: 'tpa_4', state: 'outdated' }) },
      { kind: 'schedule', view: view({ id: 'tpa_5', recipe_id: 'other' }) },
    ], 'desk');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Sends an email without asking, once a run\. Who it reaches: /u);
    expect(lines[1]).toBe('Adds a task without asking.');
  });
});

describe('D-410 slice 4a — the block in each of its states', () => {
  const models: AiAutomationModelChoice[] = [
    { id: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
    { id: 'free_pool', label: 'Free pool', goesTo: "Customers' emails go to whichever free provider in your pool answers." },
  ];
  const line = (over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_desk', called: 'Support desk',
    settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' },
    models, open: null, busy: false, canChange: true, ...over,
  });
  const settings = (over: Partial<DishAiAutomation>): DishAiAutomation =>
    ({ switched_over: true, grid: { preset: 'balanced' }, ...over }) as DishAiAutomation;

  it('reads where it stands from what the server keeps and what is set up', () => {
    expect(aiAutomationLineState(line({ settings: undefined }))).toBe('today');
    expect(aiAutomationLineState(line({ settings: settings({ switched_over: false, model_source_id: 'slot_1' }) }))).toBe('today');
    expect(aiAutomationLineState(line({ settings: settings({}) }))).toBe('choose-model');
    expect(aiAutomationLineState(line({ settings: settings({ model_source_id: 'slot_2' }) }))).toBe('model-gone');
    // Not read yet is not "gone".
    expect(aiAutomationLineState(line({ settings: settings({ model_source_id: 'slot_2' }), models: 'reading' }))).toBe('rehearsal');
    expect(aiAutomationLineState(line({ settings: settings({ model_source_id: 'slot_1', paused: true }) }))).toBe('paused');
    expect(aiAutomationLineState(line())).toBe('rehearsal');
  });

  it('in rehearsal: where its AI runs and where that sends mail, with Pause and Switch back', () => {
    const html = renderAiAutomationLine(line());
    expect(html).toContain('In rehearsal');
    expect(html).toContain('In rehearsal it drafts, and asks you before anything goes out.');
    expect(html).toContain(`${AI_AUTOMATION_MODEL_ATTR}="dsh_desk"`);
    expect(html).toContain('<option value="slot_1" selected>Your key: Fast · anthropic</option>');
    expect(html).not.toContain('Choose…');
    expect(html).toContain(e("Customers' emails go to anthropic, on your own key."));
    expect(html).toContain(AI_AUTOMATION_ALIAS_NOTE);
    expect(html).toContain(`data-recued-automation-action="${AI_AUTOMATION_ACTIONS.pause}"`);
    // Named for what it pauses: a trigger's own Pause sits on the row below.
    expect(html).toContain('>Pause its AI</button>');
    expect(html).toContain(`data-recued-automation-action="${AI_AUTOMATION_ACTIONS.switchBack}"`);
    expect(html).not.toContain(AI_AUTOMATION_ACTIONS.resume);
    expect(html).not.toContain(`"${AI_AUTOMATION_ACTIONS.switchOver}"`);
  });

  it('with no model chosen it asks for one, and says nothing is handed until then', () => {
    const html = renderAiAutomationLine(line({ settings: settings({}) }));
    expect(html).toContain('Needs you');
    expect(html).toContain('Until you do, no email is handed to it.');
    expect(html).toContain('<option value="" selected>Choose…</option>');
  });

  it('with nothing set up it links to AI models, and offers no list', () => {
    const html = renderAiAutomationLine(line({ settings: settings({}), models: [] }));
    expect(html).toContain('No model is set up.');
    expect(html).toContain('href="#settings/ai-models"');
    expect(html).not.toContain(AI_AUTOMATION_MODEL_ATTR);
  });

  it('a model no longer set up stays shown as what it runs on, and says so', () => {
    const html = renderAiAutomationLine(line({ settings: settings({ model_source_id: 'slot_2' }) }));
    expect(html).toContain('which is not set up now');
    expect(html).toContain('<option value="slot_2" selected>your key in slot 2 (not set up)</option>');
  });

  it('a read that failed or has not answered says so, and never reads as nothing set up', () => {
    expect(renderAiAutomationLine(line({ models: 'unavailable' }))).toContain('Recued could not read where its AI can run.');
    expect(renderAiAutomationLine(line({ models: 'reading' }))).toContain('Reading where its AI can run…');
    expect(renderAiAutomationLine(line({ models: 'unavailable' }))).not.toContain('No model is set up.');
  });

  it('D-410 slice 8 — paused by Recued after a payout read back different: says so, and what differed', () => {
    const html = renderAiAutomationLine(line({ settings: settings({ model_source_id: 'slot_1', paused: true,
      paused_why: { cause: 'payout_differs', payout_id: 'pay_1', at: 1, differs: ['amount', 'payee'] } }) }));
    expect(html).toContain('Recued paused it: a payout it made read back different from what Recued checked (the amount and the payee).'
      + ' Look at the payout at the vendor, then resume it. New emails wait in their cases until you do.');
    expect(html).not.toContain('Paused: new emails wait');
    // Resume sends the stored settings back with `paused: false`, which the server reads without the reason.
    expect(nextAiAutomation(settings({ model_source_id: 'slot_1', paused: true }), { kind: 'resume' })).toMatchObject({ paused: false });
  });

  it('paused: Resume in place of Pause', () => {
    const html = renderAiAutomationLine(line({ settings: settings({ model_source_id: 'slot_1', paused: true }) }));
    expect(html).toContain('Paused: new emails wait in their cases until you resume it.');
    expect(html).toContain(`"${AI_AUTOMATION_ACTIONS.resume}"`);
    expect(html).toContain('>Resume its AI</button>');
    expect(html).not.toContain(`"${AI_AUTOMATION_ACTIONS.pause}"`);
  });

  it('D-410 slice 4b — switched over, it links to its cases and its log, each named for it; on today\'s rules, to neither', () => {
    for (const state of [line(), line({ settings: settings({}) }), line({ settings: settings({ model_source_id: 'slot_1', paused: true }) }),
      line({ canChange: false })]) {
      const html = renderAiAutomationLine(state).replace(/\s+/g, ' ');
      expect(html).toContain(`<a href="#chat/cases/dsh_desk" ${AI_AUTOMATION_CASES_LINK_ATTR}="dsh_desk" aria-label="Its cases: Support desk">`);
      expect(html).toContain(`<a href="#automation/dishes/dsh_desk/log" ${AI_AUTOMATION_LOG_LINK_ATTR}="dsh_desk" aria-label="Its log: Support desk">`);
      // D-410 slice 9 (ruling 27) — and to its settings, on its page.
      expect(html).toContain(`<a href="#automation/dishes/dsh_desk/settings" ${AI_AUTOMATION_SETTINGS_LINK_ATTR}="dsh_desk" aria-label="Its settings: Support desk">`);
    }
    for (const state of [line({ settings: undefined }), line({ settings: settings({ switched_over: false, model_source_id: 'slot_1' }) })]) {
      const html = renderAiAutomationLine(state);
      expect(html).not.toContain(AI_AUTOMATION_CASES_LINK_ATTR);
      expect(html).not.toContain(AI_AUTOMATION_LOG_LINK_ATTR);
      expect(html).not.toContain(AI_AUTOMATION_SETTINGS_LINK_ATTR);
    }
  });

  it('on today\'s rules: Switch over alone, and no model list until it is opened', () => {
    const html = renderAiAutomationLine(line({ settings: undefined }));
    expect(html).toContain(e("On today's rules: it runs as it did, and hands no email to an AI."));
    expect(html).toContain(`"${AI_AUTOMATION_ACTIONS.switchOver}"`);
    expect(html).not.toContain(AI_AUTOMATION_MODEL_ATTR);
  });

  it('a page that cannot write the dish shows where it stands with no control', () => {
    const html = renderAiAutomationLine(line({ canChange: false }));
    expect(html).not.toContain('data-recued-automation-action');
    expect(html).toContain(' disabled>');
  });

  it('switching over asks where its AI runs, and confirms only once it is chosen', () => {
    const closed = renderAiAutomationLine(line({ settings: undefined, open: { kind: 'switch-over', model: '' } }));
    expect(closed).toContain('Switch over to an AI automation?');
    expect(closed).toContain('Its pre-approvals stop deciding what it does: its grid decides instead.');
    expect(closed).toMatch(new RegExp(`"${AI_AUTOMATION_ACTIONS.switchOverConfirm}"[^>]*aria-disabled="true"`, 'u'));
    const chosen = renderAiAutomationLine(line({ settings: undefined, open: { kind: 'switch-over', model: 'free_pool' } }));
    expect(chosen).not.toMatch(new RegExp(`"${AI_AUTOMATION_ACTIONS.switchOverConfirm}"[^>]*aria-disabled`, 'u'));
    expect(chosen).toContain('whichever free provider in your pool answers');
    expect(chosen).not.toContain('It stays paused');
    // Paused when it was switched back, it comes back paused, and says so.
    expect(renderAiAutomationLine(line({
      settings: settings({ switched_over: false, paused: true }), open: { kind: 'switch-over', model: 'slot_1' },
    }))).toContain('It stays paused, as you left it, until you resume it.');
    // With nothing set up there is nothing to switch over to.
    const none = renderAiAutomationLine(line({ settings: undefined, models: [], open: { kind: 'switch-over', model: '' } }));
    expect(none).toMatch(new RegExp(`"${AI_AUTOMATION_ACTIONS.switchOverConfirm}"[^>]*aria-disabled="true"`, 'u'));
  });

  it('switching back warns what stops, and what its pre-approvals reopen, read or not', () => {
    const reading = renderAiAutomationLine(line({ open: { kind: 'switch-back', preapprovals: { state: 'reading' } } }));
    // The panel's own words are its markup, written as they read.
    expect(reading).toContain("Switch back to today's rules?");
    expect(reading).toContain('any waiting for it, and any that comes in, are left for you');
    expect(reading).toMatch(new RegExp(`"${AI_AUTOMATION_ACTIONS.switchBackConfirm}"[^>]*aria-disabled="true"`, 'u'));
    const opened = renderAiAutomationLine(line({
      open: { kind: 'switch-back', preapprovals: { state: 'read', lines: ['Sends an email <without asking>.'] } },
    }));
    expect(opened).toContain('Its pre-approvals decide again, outside any grid:');
    expect(opened).toContain('Sends an email &lt;without asking&gt;.');
    expect(opened).not.toMatch(new RegExp(`"${AI_AUTOMATION_ACTIONS.switchBackConfirm}"[^>]*aria-disabled`, 'u'));
    expect(renderAiAutomationLine(line({ open: { kind: 'switch-back', preapprovals: { state: 'read', lines: [] } } })))
      .toContain('None of its triggers has a pre-approval.');
    const failed = renderAiAutomationLine(line({ open: { kind: 'switch-back', preapprovals: { state: 'failed' } } }));
    expect(failed).toContain('Recued could not read its pre-approvals');
    expect(failed).not.toContain('None of its triggers');
    // The panel replaces the block's own controls while it is open.
    expect(failed).not.toContain(`"${AI_AUTOMATION_ACTIONS.pause}"`);
  });
});

it('D-410 slice 4b — the block\'s links keep a space before their arrows at every width (a browser showed none)', () => {
  const rules = [...AI_AUTOMATION_LINE_STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .filter((rule) => rule[1]!.trim() === '.automation-ai-links a').map((rule) => rule[2]!.replace(/\s+/gu, ' ').trim());
  // The rule outside the phone's media query: a flex row whose gap is the space.
  expect(rules[0]).toMatch(/display: inline-flex;.*gap: 4px;/u);
  expect(rules.slice(1).every((rule) => !rule.includes('display'))).toBe(true);
});

describe('D-410 part 5a — what it answers, and what a lead needs, on its block (§7.3, §7.4)', () => {
  const models: AiAutomationModelChoice[] = [
    { id: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
  ];
  const view = (settings: Partial<DishAiAutomation> | undefined, over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_desk', called: 'Support desk',
    settings: settings === undefined ? undefined
      : { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', ...settings } as DishAiAutomation,
    models, open: null, busy: false, canChange: true, ...over,
  });
  const box = (value: string, extra = '') => `${AI_AUTOMATION_LEAD_NEED_ATTR}="dsh_desk" value="${value}"${extra}>`;

  it('switched over on Support: the pick, saying what Support does, and no lead', () => {
    const html = renderAiAutomationAnswers(view({}));
    expect(html).toContain(`${AI_AUTOMATION_PLAYBOOK_ATTR}="dsh_desk" aria-label="What the AI of Support desk answers"`);
    expect(html).toContain('<option value="support" selected>Support</option>');
    expect(html).toContain('<option value="per_case">Both: its AI picks for each email</option>');
    expect(html).toContain('Each case is support: a problem with something, a bill, a refund, or how to use something.');
    expect(html).not.toContain(AI_AUTOMATION_LEAD_NEED_ATTR);
    expect(html).not.toContain('A lead needs');
  });

  it('on a pick that lets a case be sales: what a lead needs, the recommended ticked, the owner\'s ticked once set', () => {
    const sales = renderAiAutomationAnswers(view({ playbook: 'sales' }));
    expect(sales).toContain('<option value="sales" selected>Sales</option>');
    expect(sales).toContain('aria-label="What a lead of Support desk needs"');
    expect(sales).toContain('<legend>A lead needs</legend>');
    expect(sales).toContain(box('need', ' checked'));
    expect(sales).toContain(box('scope', ' checked'));
    expect(sales).toContain(box('timeframe'));
    expect(sales).toContain('<span>When they want it</span>');
    // Part 5b: a lead asks the owner, with the answers the note on where its leads go names.
    expect(sales).toContain('A sales case becomes a lead once its AI has read each one ticked from email that passed its'
      + ' sender check, and a lead needs at least one. Each lead asks you: Create the lead, or Not a lead.');
    expect(sales).not.toContain('you are told');
    const owner = renderAiAutomationAnswers(view({ playbook: 'per_case', sales: { required: ['budget', 'timeframe'] } }));
    expect(owner).toContain('<option value="per_case" selected>Both: its AI picks for each email</option>');
    expect(owner).toContain('Its AI decides for each email whether it is support or sales.');
    expect(owner).toContain(box('need'));
    expect(owner).toContain(box('timeframe', ' checked'));
    expect(owner).toContain(box('budget', ' checked'));
  });

  it('holds the last box ticked, since a lead needs at least one', () => {
    const one = renderAiAutomationAnswers(view({ playbook: 'sales', sales: { required: ['scope'] } }));
    expect(one).toContain(box('scope', ' checked disabled'));
    expect(one).toContain(box('need'));
    // Its boxes only: the block has other controls (slice 12b, its fourth part: invoice reminders, held while its
    // mailboxes cannot be read).
    const needs = renderAiAutomationAnswers(view({ playbook: 'sales' })).match(/<fieldset class="automation-ai-lead-needs"[\s\S]*?<\/fieldset>/);
    expect(needs?.[0]).toContain(box('need', ' checked'));
    expect(needs?.[0]).not.toContain('disabled');
  });

  it('a page that cannot write the dish, or is writing it, shows both but lets neither move', () => {
    for (const over of [{ canChange: false }, { busy: true }]) {
      const html = renderAiAutomationAnswers(view({ playbook: 'sales' }, over));
      expect(html).toMatch(new RegExp(`${AI_AUTOMATION_PLAYBOOK_ATTR}="dsh_desk"[^>]* disabled>`));
      expect(html).toMatch(/<fieldset class="automation-ai-lead-needs"[^>]* disabled>/);
    }
  });

  it('D-410 slice 9 (ruling 27) — its line shows none of it in any state: it is on its own page, in its own block', () => {
    const answered = [AI_AUTOMATION_PLAYBOOK_ATTR, AI_AUTOMATION_LEAD_NEED_ATTR, AI_AUTOMATION_LEAD_CRM_ATTR, AI_AUTOMATION_DISCOUNT_LIMIT_ATTR];
    for (const shown of [view(undefined), view({ switched_over: false }), view({}), view({ playbook: 'sales' }),
      view({ playbook: 'per_case', paused: true }), view({ playbook: 'sales' }, { open: { kind: 'switch-back', preapprovals: { state: 'reading' } } })]) {
      const line = renderAiAutomationLine(shown);
      for (const attr of answered) expect(line).not.toContain(attr);
      expect(line).not.toContain('What it answers');
    }
    const block = renderAiAutomationAnswers(view({ playbook: 'sales' }));
    expect(block.startsWith(`<div class="automation-ai-answers" ${AI_AUTOMATION_ANSWERS_ATTR}="dsh_desk">`)).toBe(true);
    for (const attr of answered) expect(block).toContain(`${attr}="dsh_desk"`);
  });

  it('each pick and each reading has the owner\'s words', () => {
    expect(AI_AUTOMATION_PLAYBOOK_CHOICES.map((choice) => choice.value)).toEqual(['support', 'sales', 'booking', 'per_case']);
    expect(AI_AUTOMATION_LEAD_NEED_CHOICES).toEqual([
      { value: 'need', label: 'What they want' }, { value: 'scope', label: 'How many or how much' },
      { value: 'timeframe', label: 'When they want it' }, { value: 'budget', label: 'Their budget' },
    ]);
  });
});

describe('D-410 part 5a — what the pick and the boxes send: only what is not the default', () => {
  const current = {
    switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1',
    future_setting: { kept: true },
  } as unknown as DishAiAutomation;

  it('a pick other than Support is kept; Support takes the setting away; the rest goes back as it came', () => {
    expect(nextAiAutomation(current, { kind: 'playbook', playbook: 'sales' })).toEqual({ ...current, playbook: 'sales' });
    const perCase = { ...current, playbook: 'per_case', sales: { required: ['budget'] } } as DishAiAutomation;
    expect(nextAiAutomation(perCase, { kind: 'playbook', playbook: 'support' }))
      .toEqual({ ...current, sales: { required: ['budget'] } });
    expect(nextAiAutomation(perCase, { kind: 'playbook', playbook: 'sales' }))
      .toEqual({ ...current, playbook: 'sales', sales: { required: ['budget'] } });
    // Part 5c — Booking is kept, and the sales settings stay for a pick that uses them again, as on Support.
    expect(nextAiAutomation(perCase, { kind: 'playbook', playbook: 'booking' }))
      .toEqual({ ...current, playbook: 'booking', sales: { required: ['budget'] } });
  });

  it('readings other than the recommended are kept in the lead\'s order; the recommended take the setting away', () => {
    const sales = { ...current, playbook: 'sales' } as DishAiAutomation;
    expect(nextAiAutomation(sales, { kind: 'lead-needs', required: ['budget', 'need'] }))
      .toEqual({ ...sales, sales: { required: ['need', 'budget'] } });
    expect(nextAiAutomation({ ...sales, sales: { required: ['budget'] } }, { kind: 'lead-needs', required: ['scope', 'need'] }))
      .toEqual(sales);
    // A newer server's setting beside them goes back as it came.
    const newer = { ...sales, sales: { required: ['budget'], discount_limit: 10 } } as unknown as DishAiAutomation;
    expect(nextAiAutomation(newer, { kind: 'lead-needs', required: ['need', 'scope'] }))
      .toEqual({ ...sales, sales: { discount_limit: 10 } });
    expect(nextAiAutomation(newer, { kind: 'lead-needs', required: ['timeframe'] }))
      .toEqual({ ...sales, sales: { required: ['timeframe'], discount_limit: 10 } });
  });

  it('a new dish\'s answer comes to the same: only a pick other than Support, and its own readings', () => {
    expect(aiAutomationPlaybookSettings('support', ['budget'])).toEqual({});
    expect(aiAutomationPlaybookSettings('sales', ['scope', 'need'])).toEqual({ playbook: 'sales' });
    expect(aiAutomationPlaybookSettings('per_case', ['budget', 'off_terms', 'need']))
      .toEqual({ playbook: 'per_case', sales: { required: ['need', 'budget'] } });
    expect(aiAutomationPlaybookSettings('sales', undefined)).toEqual({ playbook: 'sales' });
    expect(aiAutomationPlaybookSettings('sales', [])).toEqual({ playbook: 'sales' });
    expect(aiAutomationPlaybookSettings('triage', ['budget'])).toEqual({});
    // Part 5c — Booking takes none of the sales answers the form held.
    expect(aiAutomationPlaybookSettings('booking', ['budget'], { discount_limit: 10, crm: { create: 'x', emails_new_leads: false } }))
      .toEqual({ playbook: 'booking' });
  });
});

describe('D-410 part 5b, step 4 — where its leads go, and the discount limit, on its block (§7.3; §12 5b)', () => {
  const CLOSE = 'recued-core/close.lead.create';
  const ZOHO = 'recued-core/zoho-crm-sales.lead.create';
  const PIPEDRIVE = 'recued-core/pipedrive.person.create';
  const models: AiAutomationModelChoice[] = [
    { id: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." },
  ];
  const view = (settings: Partial<DishAiAutomation>, over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_desk', called: 'Support desk',
    settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', ...settings } as DishAiAutomation,
    models, open: null, busy: false, canChange: true, ...over,
  });
  const option = (value: string, label: string, selected = false) =>
    `<option value="${value}"${selected ? ' selected' : ''}>${label}</option>`;
  const radio = (answer: 'yes' | 'no', checked = false) =>
    `${AI_AUTOMATION_LEAD_EMAILS_ATTR}="dsh_desk" value="${answer}"${checked ? ' checked' : ''}>`;
  const action = (name: string) => `data-recued-automation-action="${name}" data-rule-id="dsh_desk"`;
  /** The discount limit's box, its attributes as one string. */
  const discountBox = (html: string): string => /<input type="text"[^>]*data-recued-ai-automation-discount-limit[^>]*>/.exec(html)?.[0] ?? '';

  it('D-410 part 5c, step 2b — picking per case, where it books comes after its sales settings: Nowhere to start with', () => {
    const select = (html: string, attr: string): string => new RegExp(`<select ${attr}[^>]*>[\\s\\S]*?</select>`).exec(html)?.[0] ?? '';
    const none = renderAiAutomationAnswers(view({ playbook: 'per_case' }));
    expect(select(none, AI_AUTOMATION_BOOKING_APP_ATTR)).toContain(option('', 'Nowhere', true) + option('calcom', 'Cal.com'));
    expect(none).toContain('Choose where it books to take bookings too: until then no email is a booking, and it reads no free times.');
    expect(none.indexOf(`<select ${AI_AUTOMATION_BOOKING_APP_ATTR}`)).toBeGreaterThan(none.indexOf(AI_AUTOMATION_LEAD_NEED_ATTR));
    // Under a heading of its own, as Prices is; on Booking, where the whole page is its bookings, none.
    expect(none).toMatch(/<div class="automation-ai-bookings">\s*<p class="automation-ai-panel-title">Bookings<\/p>\s*<label class="automation-ai-model">Books on/);
    expect(renderAiAutomationAnswers(view({ playbook: 'booking' }))).not.toContain('automation-ai-bookings');
    expect(none).not.toContain(AI_AUTOMATION_PER_CASE_BOOKING_DOES);
    const set = renderAiAutomationAnswers(view({ playbook: 'per_case', booking: { app: 'calcom', event_type: '8' } },
      { bookingTypes: { app: 'calcom', types: [{ id: '7', name: 'Cut and colour' }, { id: '8', name: 'Trim' }] } }));
    expect(select(set, AI_AUTOMATION_BOOKING_TYPE_ATTR)).toContain(option('8', 'Trim', true));
    expect(set).toContain('In a booking case, it reads your free times at Cal.com for Trim, and books there through its grid.');
    expect(set).toContain(AI_AUTOMATION_BOOKING_NOTICE_ATTR);
    // What it answers says booking is one of its places once it books somewhere.
    expect(set).toContain(`<p class="automation-ai-note">${e(AI_AUTOMATION_PER_CASE_BOOKING_DOES)}</p>`);
    // Support and Sales book nowhere: no such list.
    for (const playbook of ['support', 'sales'] as const) {
      expect(renderAiAutomationAnswers(view({ playbook, booking: { app: 'calcom', event_type: '8' } }))).not.toContain(AI_AUTOMATION_BOOKING_APP_ATTR);
    }
  });

  it('D-410 part 5c, step 4a — on Booking, where it books: an app, then what it books there, as the app lists them', () => {
    const select = (html: string, attr: string): string => new RegExp(`<select ${attr}[^>]*>[\\s\\S]*?</select>`).exec(html)?.[0] ?? '';
    // Nowhere yet: the app to choose, and what that means.
    const none = renderAiAutomationAnswers(view({ playbook: 'booking' }));
    expect(select(none, AI_AUTOMATION_BOOKING_APP_ATTR)).toContain(option('', 'Choose an app', true) + option('calcom', 'Cal.com')
      + option('acuity', 'Acuity Scheduling') + option('calendly', 'Calendly'));
    expect(none).not.toContain(AI_AUTOMATION_BOOKING_TYPE_ATTR);
    expect(none).toContain('Choose where it books: until then it books nothing and reads no free times.');
    // An app picked: what it books, while it is read, then as listed; nothing chosen yet.
    const reading = renderAiAutomationAnswers(view({ playbook: 'booking' }, { bookingPick: { app: 'calcom' }, bookingTypes: 'reading' }));
    expect(select(reading, AI_AUTOMATION_BOOKING_APP_ATTR)).toContain(option('calcom', 'Cal.com', true));
    expect(select(reading, AI_AUTOMATION_BOOKING_TYPE_ATTR)).toContain(' disabled');
    expect(reading).toContain('Reading what Cal.com books…');
    const listed = renderAiAutomationAnswers(view({ playbook: 'booking' }, { bookingPick: { app: 'calcom' },
      bookingTypes: { app: 'calcom', types: [{ id: '7', name: 'Cut and colour' }, { id: '8', name: 'Trim' }] } }));
    expect(select(listed, AI_AUTOMATION_BOOKING_TYPE_ATTR)).toContain(option('', 'Choose what it books', true)
      + option('7', 'Cut and colour') + option('8', 'Trim'));
    expect(select(listed, AI_AUTOMATION_BOOKING_TYPE_ATTR)).not.toContain(' disabled');
    expect(listed).toContain('Choose what it books at Cal.com: until then it books nothing.');
    // Set: its type chosen, named; one the app no longer lists is shown as the one it books now.
    const set = renderAiAutomationAnswers(view({ playbook: 'booking', booking: { app: 'calcom', event_type: '8' } },
      { bookingTypes: { app: 'calcom', types: [{ id: '7', name: 'Cut and colour' }, { id: '8', name: 'Trim' }] } }));
    expect(select(set, AI_AUTOMATION_BOOKING_TYPE_ATTR)).toContain(option('8', 'Trim', true));
    expect(set).toContain('It reads your free times at Cal.com for Trim, and books there through its grid.');
    const gone = renderAiAutomationAnswers(view({ playbook: 'booking', booking: { app: 'calcom', event_type: '9' } },
      { bookingTypes: { app: 'calcom', types: [{ id: '7', name: 'Cut and colour' }] } }));
    expect(select(gone, AI_AUTOMATION_BOOKING_TYPE_ATTR)).toContain(option('9', 'What it books now', true));
    // Another app's list is not this one's: nothing to choose until its own is read.
    const other = renderAiAutomationAnswers(view({ playbook: 'booking' }, { bookingPick: { app: 'acuity' },
      bookingTypes: { app: 'calcom', types: [{ id: '7', name: 'Cut and colour' }] } }));
    expect(select(other, AI_AUTOMATION_BOOKING_TYPE_ATTR)).not.toContain('Cut and colour');
    expect(select(other, AI_AUTOMATION_BOOKING_TYPE_ATTR)).toContain(' disabled');
    // What the app could not read says why.
    const unread = renderAiAutomationAnswers(view({ playbook: 'booking' }, { bookingPick: { app: 'acuity' },
      bookingTypes: { app: 'acuity', unavailable: 'Acuity Scheduling has no connected account.' } }));
    expect(unread).toContain('Acuity Scheduling has no connected account.');
    // Any other pick shows none of it.
    expect(renderAiAutomationAnswers(view({ playbook: 'sales', booking: { app: 'calcom', event_type: '8' } }))).not.toContain(AI_AUTOMATION_BOOKING_APP_ATTR);
  });

  it('D-410 part 5c, step 4b — once it books somewhere, its notice period: 24 hours to start with; none while an app is picked', () => {
    const select = (html: string): string => new RegExp(`<select ${AI_AUTOMATION_BOOKING_NOTICE_ATTR}[^>]*>[\\s\\S]*?</select>`).exec(html)?.[0] ?? '';
    const set = renderAiAutomationAnswers(view({ playbook: 'booking', booking: { app: 'calcom', event_type: '8' } }));
    expect(select(set)).toContain(option('12', '12 hours') + option('24', '24 hours', true) + option('48', '48 hours') + option('72', '72 hours'));
    expect(set).toContain('A booking moved or cancelled less than 24 hours before it tells you.');
    const owners = renderAiAutomationAnswers(view({ playbook: 'booking', booking: { app: 'calcom', event_type: '8', notice_hours: 48 } }));
    expect(select(owners)).toContain(option('48', '48 hours', true));
    expect(owners).toContain('less than 48 hours before it');
    expect(renderAiAutomationAnswers(view({ playbook: 'booking' }))).not.toContain(AI_AUTOMATION_BOOKING_NOTICE_ATTR);
    expect(renderAiAutomationAnswers(view({ playbook: 'booking', booking: { app: 'calcom', event_type: '8' } }, { bookingPick: { app: 'acuity' } })))
      .not.toContain(AI_AUTOMATION_BOOKING_NOTICE_ATTR);
  });

  it('D-410 part 5c, step 4b — its notice period is kept beside where it books; 24 takes the field away', () => {
    const base = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', playbook: 'booking',
      booking: { app: 'calcom', event_type: '7' } } as DishAiAutomation;
    expect(nextAiAutomation(base, { kind: 'booking-notice', hours: 48 })).toEqual({ ...base, booking: { app: 'calcom', event_type: '7', notice_hours: 48 } });
    expect(nextAiAutomation({ ...base, booking: { app: 'calcom', event_type: '7', notice_hours: 48 } }, { kind: 'booking-notice', hours: 24 }))
      .toEqual(base);
    const nowhere = { ...base } as Record<string, unknown>;
    delete nowhere.booking;
    expect(nextAiAutomation(nowhere as unknown as DishAiAutomation, { kind: 'booking-notice', hours: 48 })).toEqual(nowhere);
  });

  it('D-410 part 5c, step 4a — where it books is kept with its app, and taken away whole', () => {
    const booking = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', playbook: 'booking' } as DishAiAutomation;
    expect(nextAiAutomation(booking, { kind: 'booking', booking: { app: 'acuity', event_type: '4410' } }))
      .toEqual({ ...booking, booking: { app: 'acuity', event_type: '4410' } });
    expect(nextAiAutomation({ ...booking, booking: { app: 'acuity', event_type: '4410' } }, { kind: 'booking', booking: undefined }))
      .toEqual(booking);
  });

  it('on Support, neither; on a pick that lets a case be sales, both, after what a lead needs: a task, no discount', () => {
    const support = renderAiAutomationAnswers(view({}));
    expect(support).not.toContain(AI_AUTOMATION_LEAD_CRM_ATTR);
    expect(support).not.toContain(AI_AUTOMATION_DISCOUNT_LIMIT_ATTR);
    // Part 5c — on Booking, neither, and no lead: it says what it does.
    const booking = renderAiAutomationAnswers(view({ playbook: 'booking' }));
    expect(booking).toContain('<option value="booking" selected>Booking</option>');
    expect(booking).toContain('Each case is a booking: a time to book, move or cancel, at one of your free times. Its grid decides when it books on its own.');
    for (const attr of [AI_AUTOMATION_LEAD_CRM_ATTR, AI_AUTOMATION_DISCOUNT_LIMIT_ATTR, 'automation-ai-lead-needs']) {
      expect(booking).not.toContain(attr);
    }
    for (const playbook of ['sales', 'per_case'] as const) {
      const html = renderAiAutomationAnswers(view({ playbook }));
      expect(html).toContain(`<select ${AI_AUTOMATION_LEAD_CRM_ATTR}="dsh_desk" aria-label="Where the leads of Support desk go">`);
      expect(html).toContain(option('', 'A task in Recued', true) + option(CLOSE, 'A lead in Close')
        + option(ZOHO, 'A lead in Zoho CRM') + option(PIPEDRIVE, 'A contact in Pipedrive'));
      expect(html).toContain('Create the lead makes a task in Recued, one per person: their later conversations join it'
        + ' while it is open.');
      // A task asks nothing: no question, no Save.
      expect(html).not.toContain(AI_AUTOMATION_LEAD_EMAILS_ATTR);
      expect(html).not.toContain(AI_AUTOMATION_ACTIONS.leadCrmConfirm);
      expect(discountBox(html)).toContain('value=""');
      expect(discountBox(html)).toContain('placeholder="None"');
      expect(discountBox(html)).not.toMatch(/aria-invalid|disabled|readonly/);
      expect(html).toContain('None: a discount a customer asks for is off your listed terms, so their case is handed to you.');
      // In the block's order: what a lead needs, where it goes, then the discount.
      const at = (text: string) => html.indexOf(text);
      expect(at('A lead needs at least one.')).toBeLessThan(at(AI_AUTOMATION_LEAD_CRM_ATTR));
      expect(at(AI_AUTOMATION_LEAD_CRM_ATTR)).toBeLessThan(at(AI_AUTOMATION_DISCOUNT_LIMIT_ATTR));
    }
  });

  it('a CRM kept is picked, its answer ticked as saved, with no Save: a change to it is sent as it is made', () => {
    const yes = renderAiAutomationAnswers(view({ playbook: 'sales', sales: { crm: { create: CLOSE, emails_new_leads: true } } }));
    expect(yes).toContain(option(CLOSE, 'A lead in Close', true));
    expect(yes).toContain(option('', 'A task in Recued'));
    expect(yes).toContain('Create the lead makes a lead in Close on your Close connection, one per person: their later'
      + ' conversations are kept with it while it is there. Recued finds only the leads it made.');
    expect(yes).toContain('<legend>Does Close email new leads?</legend>');
    expect(yes).toContain('aria-label="Does Close email new leads? (Support desk)"');
    expect(yes).toContain(radio('yes', true));
    expect(yes).toContain(radio('no'));
    expect(yes).toContain(`name="ai-lead-emails-dsh_desk" ${radio('no')}`);
    expect(yes).toContain(e("With a yes, each lead's ask tells you Close will email the person when you create the lead."));
    expect(yes).not.toContain(AI_AUTOMATION_ACTIONS.leadCrmConfirm);
    expect(yes).not.toContain(AI_AUTOMATION_ACTIONS.leadCrmCancel);
    const no = renderAiAutomationAnswers(view({ playbook: 'per_case', sales: { crm: { create: PIPEDRIVE, emails_new_leads: false } } }));
    expect(no).toContain(option(PIPEDRIVE, 'A contact in Pipedrive', true));
    expect(no).toContain('<legend>Does Pipedrive email new contacts?</legend>');
    expect(no).toContain(radio('yes'));
    expect(no).toContain(radio('no', true));
    expect(no).toContain('Create the lead makes a contact in Pipedrive on your Pipedrive connection');
  });

  it('a CRM picked and not saved asks with neither answer ticked; its Save waits for one, beside Cancel', () => {
    const asked = renderAiAutomationAnswers(view({ playbook: 'sales' }, { leadCrmPick: { create: ZOHO, emails: null } }));
    expect(asked).toContain(option(ZOHO, 'A lead in Zoho CRM', true));
    expect(asked).toContain(option('', 'A task in Recued'));
    expect(asked).toContain('<legend>Does Zoho CRM email new leads?</legend>');
    expect(asked).toContain(radio('yes'));
    expect(asked).toContain(radio('no'));
    expect(asked).toContain(`${action(AI_AUTOMATION_ACTIONS.leadCrmConfirm)}
    aria-label="Send the leads of Support desk to Zoho CRM" aria-disabled="true">Send its leads to Zoho CRM</button>`);
    expect(asked).toContain(`${action(AI_AUTOMATION_ACTIONS.leadCrmCancel)}
    aria-label="Keep where the leads of Support desk go">Cancel</button>`);
    const answered = renderAiAutomationAnswers(view({ playbook: 'sales' }, { leadCrmPick: { create: ZOHO, emails: false } }));
    expect(answered).toContain(radio('no', true));
    expect(answered).toContain(`${action(AI_AUTOMATION_ACTIONS.leadCrmConfirm)}
    aria-label="Send the leads of Support desk to Zoho CRM">Send its leads to Zoho CRM</button>`);
    // A pick over a CRM kept shows the pick, its own question, and neither of the kept CRM's answers.
    const over = renderAiAutomationAnswers(view({ playbook: 'sales', sales: { crm: { create: CLOSE, emails_new_leads: true } } },
      { leadCrmPick: { create: PIPEDRIVE, emails: null } }));
    expect(over).toContain(option(PIPEDRIVE, 'A contact in Pipedrive', true));
    expect(over).toContain(option(CLOSE, 'A lead in Close'));
    expect(over).toContain('<legend>Does Pipedrive email new contacts?</legend>');
    expect(over).toContain(radio('yes'));
    expect(over).toContain(radio('no'));
    expect(over).toContain('aria-label="Send the leads of Support desk to Pipedrive" aria-disabled="true">Send its leads to Pipedrive</button>');
  });

  it('a CRM this app does not know stays shown as where its leads go, asking nothing of it', () => {
    const html = renderAiAutomationAnswers(view({ playbook: 'sales', sales: { crm: { create: 'recued-core/newcrm.lead.create', emails_new_leads: true } } }));
    expect(html).toContain(option('recued-core/newcrm.lead.create', 'A CRM this app does not know', true));
    expect(html).toContain(option('', 'A task in Recued'));
    expect(html).toContain('Its leads go to a CRM this app does not know. Update the app to see where.');
    expect(html).not.toContain(AI_AUTOMATION_LEAD_EMAILS_ATTR);
    const list = /<select data-recued-ai-automation-lead-crm[\s\S]*?<\/select>/.exec(html)?.[0] ?? '';
    expect(list.match(/ selected>/g)).toHaveLength(1);
  });

  it('a limit kept shows as written, saying what its AI may offer; one typed that is not a limit stays, saying what one is', () => {
    const kept = renderAiAutomationAnswers(view({ playbook: 'sales', sales: { discount_limit: 12.5 } }));
    expect(discountBox(kept)).toContain('value="12.5"');
    expect(kept).toContain('Its AI may offer up to 12.5% off your listed prices to anyone who asks for a discount. A reply'
      + ' offering more, or a sum off, asks you first.');
    expect(discountBox(kept)).toContain('aria-label="The largest discount Support desk offers, in percent of your listed prices"');
    expect(discountBox(kept)).toContain('aria-describedby="ai-discount-note-dsh_desk"');
    expect(kept).toContain('<p class="automation-ai-note" id="ai-discount-note-dsh_desk">');
    const typed = renderAiAutomationAnswers(view({ playbook: 'sales', sales: { discount_limit: 12.5 } }, { discountTyped: '150' }));
    expect(discountBox(typed)).toContain('value="150"');
    expect(discountBox(typed)).toContain('aria-invalid="true"');
    expect(typed).toContain(`<p class="automation-ai-note automation-ai-note--error" id="ai-discount-note-dsh_desk" role="alert">
      ${AI_AUTOMATION_DISCOUNT_LIMIT_INVALID}</p>`);
    expect(typed).not.toContain('Its AI may offer up to');
  });

  it('a page that cannot write the dish lets none move; one writing it keeps the discount\'s box, read-only', () => {
    const settings = { playbook: 'sales' as const, sales: { crm: { create: CLOSE, emails_new_leads: true } } };
    const cannot = renderAiAutomationAnswers(view(settings, { canChange: false }));
    expect(cannot).toMatch(new RegExp(`${AI_AUTOMATION_LEAD_CRM_ATTR}="dsh_desk"[^>]* disabled>`));
    expect(cannot).toMatch(/aria-label="Does Close email new leads\? \(Support desk\)" disabled>/);
    expect(discountBox(cannot)).toMatch(/ disabled>$/);
    const writing = renderAiAutomationAnswers(view(settings, { busy: true, leadCrmPick: { create: ZOHO, emails: true } }));
    expect(writing).toMatch(new RegExp(`${AI_AUTOMATION_LEAD_CRM_ATTR}="dsh_desk"[^>]* disabled>`));
    expect(writing).toMatch(/aria-label="Does Zoho CRM email new leads\? \(Support desk\)" disabled>/);
    expect(discountBox(writing)).toMatch(/ readonly aria-busy="true">$/);
    expect(discountBox(writing)).not.toContain('disabled');
    expect(writing).toContain('aria-disabled="true" aria-busy="true">Saving…</button>');
  });

  it('each place has the owner\'s words, in contracts\' order, and says what Create the lead does there', () => {
    expect(AI_AUTOMATION_LEAD_CRM_CHOICES).toEqual([
      { value: '', label: 'A task in Recued' },
      { value: CLOSE, label: 'A lead in Close' },
      { value: ZOHO, label: 'A lead in Zoho CRM' },
      { value: PIPEDRIVE, label: 'A contact in Pipedrive' },
    ]);
    expect(aiAutomationLeadCrmNote(ZOHO)).toBe('Create the lead makes a lead in Zoho CRM on your Zoho CRM connection, one per'
      + ' person: their later conversations are kept with it while it is there. Recued finds only the leads it made.');
    expect(aiAutomationDiscountNote(10)).toContain('up to 10% off');
    expect(aiAutomationDiscountNote(undefined)).toContain('None:');
  });
});

describe('D-410 part 5b, step 4 — what they send: only what is set, the rest of `sales` as it came', () => {
  const CLOSE = 'recued-core/close.lead.create';
  const current = {
    switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', playbook: 'sales',
    future_setting: { kept: true },
  } as unknown as DishAiAutomation;
  const crm = { create: CLOSE, emails_new_leads: true };

  it('a CRM is kept with its answer; none takes it away, and an empty `sales` with it', () => {
    expect(nextAiAutomation(current, { kind: 'lead-crm', crm })).toEqual({ ...current, sales: { crm } });
    const both = { ...current, sales: { required: ['budget'], crm, future: 1 } } as unknown as DishAiAutomation;
    expect(nextAiAutomation(both, { kind: 'lead-crm', crm: { create: CLOSE, emails_new_leads: false } }))
      .toEqual({ ...current, sales: { required: ['budget'], crm: { create: CLOSE, emails_new_leads: false }, future: 1 } });
    expect(nextAiAutomation(both, { kind: 'lead-crm', crm: undefined }))
      .toEqual({ ...current, sales: { required: ['budget'], future: 1 } });
    expect(nextAiAutomation({ ...current, sales: { crm } } as DishAiAutomation, { kind: 'lead-crm', crm: undefined })).toEqual(current);
  });

  it('a limit is kept; none takes it away; the readings and the CRM stay', () => {
    expect(nextAiAutomation(current, { kind: 'discount-limit', limit: 12.5 })).toEqual({ ...current, sales: { discount_limit: 12.5 } });
    const set = { ...current, sales: { required: ['budget'], crm, discount_limit: 10 } } as DishAiAutomation;
    expect(nextAiAutomation(set, { kind: 'discount-limit', limit: 15 }))
      .toEqual({ ...current, sales: { required: ['budget'], crm, discount_limit: 15 } });
    expect(nextAiAutomation(set, { kind: 'discount-limit', limit: undefined }))
      .toEqual({ ...current, sales: { required: ['budget'], crm } });
    expect(nextAiAutomation({ ...current, sales: { discount_limit: 10 } } as DishAiAutomation, { kind: 'discount-limit', limit: undefined }))
      .toEqual(current);
    // What a lead needs, moved, keeps the CRM and the limit.
    expect(nextAiAutomation(set, { kind: 'lead-needs', required: ['need', 'scope'] }))
      .toEqual({ ...current, sales: { crm, discount_limit: 10 } });
  });

  it('a limit typed is read as the owner writes one: blank is none; a share above none and below all, a decimal place at most', () => {
    for (const [typed, limit] of [['', undefined], ['   ', undefined], ['10', 10], [' 10 ', 10], ['12.5', 12.5], ['12,5', 12.5],
      ['12,5 %', 12.5], ['10%', 10], ['0.5', 0.5], ['99.9', 99.9], ['05', 5], ['10.0', 10]] as const) {
      expect(readAiAutomationDiscountLimit(typed), typed).toEqual({ limit });
    }
    for (const typed of ['0', '0.0', '100', '150', '12.55', '1,000', '-5', '+5', '.5', '5.', 'abc', '1e1', '10 percent', '% 10', '1 0']) {
      expect(readAiAutomationDiscountLimit(typed), typed).toBeNull();
    }
  });
});

describe('D-410 slice 9 (ruling 27) — the changes its own page makes', () => {
  const kept = {
    switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', important: ['@vip.example'], new_sender_floor: true,
  } as DishAiAutomation;
  it('its grid, kept whole with everything else as the server keeps it', () => {
    expect(nextAiAutomation(kept, { kind: 'grid', grid: { preset: 'cautious' } })).toEqual({ ...kept, grid: { preset: 'cautious' } });
  });
  it('the new-sender floor on, or off (the setting goes), and a list whole, or gone when empty', () => {
    const { new_sender_floor: _floor, ...withoutFloor } = kept;
    expect(nextAiAutomation(kept, { kind: 'new-sender-floor', on: false })).toEqual(withoutFloor);
    expect(nextAiAutomation(withoutFloor as never, { kind: 'new-sender-floor', on: true })).toEqual(kept);
    expect(nextAiAutomation(kept, { kind: 'sender-list', list: 'blocked', entries: ['@spam.example'] }))
      .toEqual({ ...kept, blocked: ['@spam.example'] });
    const { important: _important, ...withoutImportant } = kept;
    expect(nextAiAutomation(kept, { kind: 'sender-list', list: 'important', entries: [] })).toEqual(withoutImportant);
  });
  it('part 3 — its notes whole: a set chosen where there was none is reviewed then; one added or taken off keeps its date', () => {
    const AT = 1_765_000_000_000;
    const chosen = nextAiAutomation(kept, { kind: 'notes', memory_ids: ['umem_prices'], at: AT });
    expect(chosen).toEqual({ ...kept, knowledge: { memory_ids: ['umem_prices'], reviewed_at: AT } });
    const reviewed = { ...kept, knowledge: { memory_ids: ['umem_prices'], reviewed_at: 5 } } as DishAiAutomation;
    expect(nextAiAutomation(reviewed, { kind: 'notes', memory_ids: ['umem_prices', 'umem_hours'], at: AT }))
      .toEqual({ ...kept, knowledge: { memory_ids: ['umem_prices', 'umem_hours'], reviewed_at: 5 } });
    // Never reviewed, and added to: still never reviewed.
    const never = { ...kept, knowledge: { memory_ids: ['umem_prices'] } } as DishAiAutomation;
    expect(nextAiAutomation(never, { kind: 'notes', memory_ids: ['umem_prices', 'umem_hours'], at: AT }))
      .toEqual({ ...kept, knowledge: { memory_ids: ['umem_prices', 'umem_hours'] } });
    // None left: the set goes, its date with it.
    expect(nextAiAutomation(reviewed, { kind: 'notes', memory_ids: [], at: AT })).toEqual(kept);
    // Still correct: the date, now; a dish with no notes is left as it is.
    expect(nextAiAutomation(never, { kind: 'notes-reviewed', at: AT }))
      .toEqual({ ...kept, knowledge: { memory_ids: ['umem_prices'], reviewed_at: AT } });
    expect(nextAiAutomation(kept, { kind: 'notes-reviewed', at: AT })).toEqual(kept);
    // What it builds is what a dish keeps.
    expect(parseDishAiAutomation(chosen)).toEqual({ ok: true, value: chosen });
  });
  it('part 3 — its lookups whole, the data it was granted by name kept as it is; none left, no reach', () => {
    const ORDERS = 'recued-core/shopify.order.search';
    const CUSTOMER = 'recued-core/shopify.customer.search';
    const granted = { ...kept, reach: { lookups: [ORDERS], data: ['recued-core/bookings.list'] } } as DishAiAutomation;
    expect(nextAiAutomation(granted, { kind: 'lookups', lookups: [ORDERS, CUSTOMER] }))
      .toEqual({ ...kept, reach: { data: ['recued-core/bookings.list'], lookups: [ORDERS, CUSTOMER] } });
    expect(nextAiAutomation(granted, { kind: 'lookups', lookups: [] })).toEqual({ ...kept, reach: { data: ['recued-core/bookings.list'] } });
    const looked = { ...kept, reach: { lookups: [ORDERS] } } as DishAiAutomation;
    expect(nextAiAutomation(looked, { kind: 'lookups', lookups: [] })).toEqual(kept);
    const allowed = nextAiAutomation(kept, { kind: 'lookups', lookups: [CUSTOMER] });
    expect(allowed).toEqual({ ...kept, reach: { lookups: [CUSTOMER] } });
    expect(parseDishAiAutomation(allowed)).toEqual({ ok: true, value: allowed });
  });
});

describe('D-410 slice 12d — a store-orders automation\'s block (ruling 31)', () => {
  const line = (over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_shop', called: 'Shop orders', works: 'store_orders',
    settings: { switched_over: true, grid: { preset: 'balanced' } }, models: 'unavailable', open: null, busy: false, canChange: true,
    autoSwitch: true, ...over,
  });

  it('runs no model: switched over with none, it follows its store, never waiting for a model, nor "needing you"', () => {
    expect(aiAutomationLineState(line())).toBe('rehearsal');
    expect(aiAutomationLineState(line({ settings: { switched_over: true, grid: { preset: 'balanced' }, paused: true } }))).toBe('paused');
    expect(aiAutomationLineState(line({ settings: undefined }))).toBe('today');
    expect(aiAutomationLineState({ ...line(), works: undefined })).toBe('choose-model');
  });

  it('says what it does with its store\'s orders, links its settings, and no cases, log, model or Auto', () => {
    const html = renderAiAutomationLine(line()).replace(/\s+/g, ' ');
    // With no days set it tells no order late, and says none; with days, it names them.
    expect(html).toContain(e('It follows each order of its store as a case, and tells you when one is cancelled or refunded.'
      + ' It acts on no order.'));
    const within = (days: number): string => renderAiAutomationLine(line({
      settings: { switched_over: true, grid: { preset: 'balanced' }, store_orders: { send_within_days: days } },
    })).replace(/\s+/g, ' ');
    expect(within(3)).toContain(e('tells you when one is cancelled or refunded, or not sent within 3 days of its payment.'
      + ' It acts on no order.'));
    expect(within(1)).toContain(e('or not sent within 1 day of its payment.'));
    // D-410 slice 12d, its drive — no log: it decides nothing in its cases, so its log would stay empty.
    expect(html).not.toContain(AI_AUTOMATION_LOG_LINK_ATTR);
    expect(html).not.toContain('Its log');
    expect(renderAiAutomationLine({ ...line(), works: 'paid_documents' })).toContain(AI_AUTOMATION_LOG_LINK_ATTR);
    expect(html).toContain(AI_AUTOMATION_SETTINGS_LINK_ATTR);
    expect(html).not.toContain(AI_AUTOMATION_CASES_LINK_ATTR);
    expect(html).not.toContain(AI_AUTOMATION_MODEL_ATTR);
    expect(html).not.toContain('where its AI can run');
    // It acts on no order, so Auto would change nothing: no switch for it, though the page could switch one.
    expect(html).not.toContain(`"${AI_AUTOMATION_ACTIONS.autoOn}"`);
    expect(html).not.toContain(`"${AI_AUTOMATION_ACTIONS.autoOff}"`);
    expect(renderAiAutomationLine({ ...line(), works: 'paid_documents' })).toContain(`"${AI_AUTOMATION_ACTIONS.autoOn}"`);
    // Following, never in rehearsal nor on Auto; and it pauses itself, running no AI.
    expect(html).toContain('>Following</span>');
    expect(html).not.toContain('In rehearsal');
    expect(html).toContain('>Pause it</button>');
    expect(html).not.toContain('Pause its AI');
    const paused = renderAiAutomationLine(line({ settings: { switched_over: true, grid: { preset: 'balanced' }, paused: true } }));
    expect(paused).toContain('>Resume it</button>');
    expect(paused).toContain('>Paused</span>');
    expect(renderAiAutomationLine({ ...line(), works: 'paid_documents' })).toContain('Pause its AI');
    expect(renderAiAutomationLine(line({ settings: undefined }))).toContain(e("On today's rules: run it to see your store's orders paid and not yet sent."));
    expect(renderAiAutomationLine(line({ settings: { switched_over: true, grid: { preset: 'balanced' }, paused: true } })))
      .toContain(e('Paused: its store\'s orders are not read until you resume it, and then it catches up.'));
  });

  it('switching over says what it will do and will not, with no model to choose; switching back, what stops', () => {
    const over = renderAiAutomationLine(line({ settings: undefined, open: { kind: 'switch-over', model: '' } })).replace(/\s+/g, ' ');
    expect(over).toContain('It reads your store every few minutes, and follows each order paid from now on as a case.');
    expect(over).toContain('It tells you when an order is cancelled or refunded, and when one is not sent within the days you set in its settings.');
    expect(over).toContain('It acts on no order: it buys no label, sends no tracking and writes to no customer. It runs no AI model.');
    expect(over).not.toContain(AI_AUTOMATION_MODEL_ATTR);
    const confirm = over.slice(over.indexOf(`"${AI_AUTOMATION_ACTIONS.switchOverConfirm}"`));
    expect(confirm.slice(0, confirm.indexOf('>'))).not.toContain('aria-disabled');
    const back = renderAiAutomationLine(line({ open: { kind: 'switch-back', preapprovals: { state: 'ready', lines: [] } } as never }));
    expect(back).toContain('It stops following its store\'s orders: none is read from now on, and nothing more is told.');
    expect(back).not.toContain('working emails');
  });

  it('its own setting is sent on what the dish keeps: each field set or left out, none left takes it away', () => {
    const kept = { switched_over: true, grid: { preset: 'balanced' }, paused: false,
      store_orders: { send_within_days: 2, later_field: 'kept' } } as unknown as DishAiAutomation;
    const over = { currency: 'GBP', amount: '250.00' };
    expect(nextAiAutomation(kept, { kind: 'store-orders', send_within_days: 5, important_over: over })).toEqual({
      switched_over: true, grid: { preset: 'balanced' }, paused: false,
      store_orders: { later_field: 'kept', send_within_days: 5, important_over: over },
    });
    // A field left out goes; one this app does not know stays.
    expect(nextAiAutomation(kept, { kind: 'store-orders', send_within_days: undefined, important_over: over }))
      .toMatchObject({ store_orders: { later_field: 'kept', important_over: over } });
    expect((nextAiAutomation(kept, { kind: 'store-orders', send_within_days: undefined, important_over: over })
      .store_orders as object)).not.toHaveProperty('send_within_days');
    // None left: the setting goes.
    const plain = { switched_over: true, grid: { preset: 'balanced' }, store_orders: { send_within_days: 2 } } as DishAiAutomation;
    expect(nextAiAutomation(plain, { kind: 'store-orders', send_within_days: undefined, important_over: undefined }))
      .toEqual({ switched_over: true, grid: { preset: 'balanced' } });
    expect(parseDishAiAutomation(nextAiAutomation(plain, { kind: 'store-orders', send_within_days: 9, important_over: undefined })))
      .toEqual({ ok: true, value: { switched_over: true, grid: { preset: 'balanced' }, store_orders: { send_within_days: 9 } } });
  });

  it('shows none of an email automation\'s answers: follow-ups, invoices or errands', () => {
    const answers = renderAiAutomationAnswers(line());
    expect(answers).not.toContain(AI_AUTOMATION_FOLLOWS_UP_ATTR);
    expect(answers).not.toContain(AI_AUTOMATION_HANDLES_ERRANDS_ATTR);
  });
});

describe('D-410 part 5d, step 4b — a paid-documents automation\'s block (§7.6)', () => {
  const line = (over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_docs', called: 'Paid briefs', works: 'paid_documents',
    settings: { switched_over: true, grid: { preset: 'balanced' } }, models: 'unavailable', open: null, busy: false, canChange: true,
    ...over,
  });

  it('runs no model: switched over with none, it is in rehearsal, never waiting for a model, nor "needing you"', () => {
    expect(aiAutomationLineState(line())).toBe('rehearsal');
    expect(aiAutomationLineState(line({ settings: { switched_over: true, grid: { preset: 'balanced' }, paused: true } }))).toBe('paused');
    expect(aiAutomationLineState(line({ settings: undefined }))).toBe('today');
    // An email automation in the same settings waits for its model (control).
    expect(aiAutomationLineState({ ...line(), works: undefined })).toBe('choose-model');
  });

  it('says what it does with paid orders, links its log and its settings, and no cases or model list', () => {
    const html = renderAiAutomationLine(line()).replace(/\s+/g, ' ');
    expect(html).toContain(e('It works each paid order as a case. In rehearsal it asks you before making each document, and every time before sending one.'));
    expect(html).toContain(AI_AUTOMATION_LOG_LINK_ATTR);
    expect(html).toContain(AI_AUTOMATION_SETTINGS_LINK_ATTR);
    expect(html).not.toContain(AI_AUTOMATION_CASES_LINK_ATTR);
    expect(html).not.toContain(AI_AUTOMATION_MODEL_ATTR);
    expect(html).not.toContain('email');
    // Nor where its AI can run, being read or not: it runs none.
    expect(html).not.toContain('where its AI can run');
    expect(renderAiAutomationLine(line({ models: 'reading' }))).not.toContain('where its AI can run');
    expect(renderAiAutomationLine(line({ settings: undefined }))).toContain(e("On today's rules: you make and send each paid document yourself, as now."));
    expect(renderAiAutomationLine(line({ settings: { switched_over: true, grid: { preset: 'balanced' }, paused: true } })))
      .toContain('Paused: paid orders wait in their cases until you resume it.');
  });

  it('switching over says what it will do with no model to choose, and its Switch over is open; switching back, what stops', () => {
    const over = renderAiAutomationLine(line({ settings: undefined, open: { kind: 'switch-over', model: '' } })).replace(/\s+/g, ' ');
    // The panel's words are its own markup, as an email automation's are.
    // D-410 slice 7, part 4 — until its template is learned.
    expect(over).toContain("It works each paid order as a case: it makes the document with this dish's template and mode, then asks you before sending it to the customer, until you approve three made from one template.");
    expect(over).toContain('In rehearsal it asks you before making each document too.');
    expect(over).not.toContain(AI_AUTOMATION_MODEL_ATTR);
    const confirm = over.slice(over.indexOf(`"${AI_AUTOMATION_ACTIONS.switchOverConfirm}"`));
    expect(confirm.slice(0, confirm.indexOf('>'))).not.toContain('aria-disabled');
    const back = renderAiAutomationLine(line({ open: { kind: 'switch-back', preapprovals: { state: 'ready', lines: [] } } as never }));
    expect(back).toContain('It stops working paid orders: every order paid from now on is left to you.');
    expect(back).not.toContain('working emails');
  });

  it('step 4c — the offer it works: named, or taken away for every offer no other names', () => {
    const base = { switched_over: true, grid: { preset: 'balanced' } } as DishAiAutomation;
    expect(nextAiAutomation(base, { kind: 'paid-documents-offer', offer_id: 'brief' }))
      .toEqual({ switched_over: true, grid: { preset: 'balanced' }, paid_documents: { offer_id: 'brief' } });
    expect(nextAiAutomation({ ...base, paid_documents: { offer_id: 'brief' } } as never, { kind: 'paid-documents-offer' }))
      .toEqual({ switched_over: true, grid: { preset: 'balanced' } });
  });

  it('switching over with no model sends switched over alone, the rest as the server keeps it', () => {
    expect(nextAiAutomation(undefined, { kind: 'switch-over' })).toEqual({ switched_over: true, grid: { preset: 'balanced' } });
    expect(nextAiAutomation({ switched_over: false, grid: { preset: 'cautious' }, paid_documents: { offer_id: 'brief' } } as never,
      { kind: 'switch-over' })).toEqual({ switched_over: true, grid: { preset: 'cautious' }, paid_documents: { offer_id: 'brief' } });
  });
});

describe('D-410 slice 10, part 4 — what its limits and its AI line send: the whole setting, one field moved', () => {
  const kept = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', paused: false } as DishAiAutomation;

  it('its limits: the owner\'s, or none for Recued\'s; what it builds is what a dish keeps', () => {
    const own = nextAiAutomation(kept, { kind: 'limits', limits: { per_hour: 4, per_day: 30 } });
    expect(own).toEqual({ ...kept, limits: { per_hour: 4, per_day: 30 } });
    expect(parseDishAiAutomation(own)).toEqual({ ok: true, value: own });
    expect(nextAiAutomation(own as unknown as DishAiAutomation, { kind: 'limits', limits: { per_hour: 9, per_day: 9 } }))
      .toEqual({ ...kept, limits: { per_hour: 9, per_day: 9 } });
    expect(nextAiAutomation(own as unknown as DishAiAutomation, { kind: 'limits', limits: undefined })).toEqual(kept);
    // Only the two numbers go: nothing else the change carried.
    const carried = { per_hour: 2, per_day: 3, extra: true } as unknown as { per_hour: number; per_day: number };
    expect(nextAiAutomation(kept, { kind: 'limits', limits: carried })).toEqual({ ...kept, limits: { per_hour: 2, per_day: 3 } });
  });

  it('its AI line: the owner\'s words, none, or Recued\'s; whom it speaks for kept as it is', () => {
    expect(nextAiAutomation(kept, { kind: 'ai-line', line: 'Drafted by AI.' }))
      .toEqual({ ...kept, voice: { speaks_for: 'business', ai_line: 'Drafted by AI.' } });
    const owner = { ...kept, voice: { speaks_for: 'owner' } } as DishAiAutomation;
    const off = nextAiAutomation(owner, { kind: 'ai-line', line: '' });
    expect(off).toEqual({ ...kept, voice: { speaks_for: 'owner', ai_line: '' } });
    expect(parseDishAiAutomation(off)).toEqual({ ok: true, value: off });
    // Recued's: its words go, whom it speaks for stays; with none set, no voice at all.
    expect(nextAiAutomation(off as unknown as DishAiAutomation, { kind: 'ai-line', line: undefined })).toEqual(owner);
    const own = { ...kept, voice: { speaks_for: 'business', ai_line: 'Mine.' } } as DishAiAutomation;
    expect(nextAiAutomation(own, { kind: 'ai-line', line: undefined })).toEqual({ ...kept, voice: { speaks_for: 'business' } });
    expect(nextAiAutomation(kept, { kind: 'ai-line', line: undefined })).toEqual(kept);
  });
});

describe('D-410 slice 10, part 4 — when its Notify first cells tell the owner: kept with its grid, and set whole', () => {
  const timed = {
    switched_over: true, model_source_id: 'slot_1',
    grid: { preset: 'hands_off', notify_first: { timings: { 'normal.4': 'your_day' }, wait_minutes: 20 } },
  } as DishAiAutomation;

  it('a grid changed on its page keeps the timings it had, since a timing stays with its cell; one naming its own keeps those', () => {
    const next = nextAiAutomation(timed, { kind: 'grid', grid: { preset: 'balanced' } });
    expect(next).toEqual({ ...timed, grid: { preset: 'balanced', notify_first: { timings: { 'normal.4': 'your_day' }, wait_minutes: 20 } } });
    expect(parseDishAiAutomation(next)).toEqual({ ok: true, value: next });
    expect(nextAiAutomation(timed, { kind: 'grid', grid: { preset: 'custom', cells: GRID_PRESETS.cautious } }).grid)
      .toEqual({ preset: 'custom', cells: GRID_PRESETS.cautious, notify_first: { timings: { 'normal.4': 'your_day' }, wait_minutes: 20 } });
    expect(nextAiAutomation(timed, { kind: 'grid', grid: { preset: 'cautious', notify_first: { wait_minutes: 5 } } }).grid)
      .toEqual({ preset: 'cautious', notify_first: { wait_minutes: 5 } });
    // A grid with none gets none.
    const plain = { ...timed, grid: { preset: 'hands_off' } } as DishAiAutomation;
    expect(nextAiAutomation(plain, { kind: 'grid', grid: { preset: 'balanced' } }).grid).toEqual({ preset: 'balanced' });
  });

  it('its Notify first settings, set whole on its grid, its cells as they are; none goes back to Recued\'s', () => {
    const next = nextAiAutomation(timed, { kind: 'notify-first', notify_first: { timings: { 'normal.4': 'close_the_day' } } });
    expect(next).toEqual({ ...timed, grid: { preset: 'hands_off', notify_first: { timings: { 'normal.4': 'close_the_day' } } } });
    expect(parseDishAiAutomation(next)).toEqual({ ok: true, value: next });
    expect(nextAiAutomation(timed, { kind: 'notify-first', notify_first: undefined })).toEqual({ ...timed, grid: { preset: 'hands_off' } });
    const custom = { ...timed, grid: { preset: 'custom', cells: GRID_PRESETS.hands_off } } as DishAiAutomation;
    expect(nextAiAutomation(custom, { kind: 'notify-first', notify_first: { wait_minutes: 3 } }).grid)
      .toEqual({ preset: 'custom', cells: GRID_PRESETS.hands_off, notify_first: { wait_minutes: 3 } });
  });
});


describe('D-410 slice 12a, part 4 — a mail automation\'s follow-ups, on its page (ruling 29)', () => {
  const view = (settings: Partial<DishAiAutomation>, over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_desk', called: 'Support desk', models: [], open: null, busy: false, canChange: true,
    settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', ...settings } as DishAiAutomation, ...over,
  });
  const box = `${AI_AUTOMATION_FOLLOWS_UP_ATTR}="dsh_desk"`;

  it('a box under Follow-ups, off as a dish starts, its note naming what on and off do', () => {
    const off = renderAiAutomationAnswers(view({}));
    expect(off).toContain('Follow-ups');
    expect(off).toContain(`<input type="checkbox" ${box}>`);
    expect(off).toContain('<span>Follow up on messages you watch</span>');
    expect(off).toContain(e('On, it follows up each message you watch and give it'));
    expect(off).toContain(e('Off, your reply watches save a follow-up draft for you to review.'));
    expect(renderAiAutomationAnswers(view({ follows_up: true }))).toContain(`<input type="checkbox" ${box} checked>`);
  });

  it('held while the page writes or the owner cannot change it; a paid-documents automation has none', () => {
    expect(renderAiAutomationAnswers(view({}, { busy: true }))).toContain(`<input type="checkbox" ${box} disabled>`);
    expect(renderAiAutomationAnswers(view({ follows_up: true }, { canChange: false }))).toContain(`${box} checked disabled>`);
    expect(renderAiAutomationAnswers(view({}, { works: 'paid_documents' }))).not.toContain(AI_AUTOMATION_FOLLOWS_UP_ATTR);
  });

  it('on sends the whole setting with it on; off takes it away, keeping the rest', () => {
    const current = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', playbook: 'sales' } as DishAiAutomation;
    expect(nextAiAutomation(current, { kind: 'follows-up', on: true })).toEqual({ ...current, follows_up: true });
    expect(nextAiAutomation({ ...current, follows_up: true }, { kind: 'follows-up', on: false })).toEqual(current);
  });
});

describe('D-410 slice 12b, its fourth part — a mail automation\'s invoice reminders, on its page (§7.5)', () => {
  const view = (settings: Partial<DishAiAutomation>, over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_desk', called: 'Support desk', models: [], open: null, busy: false, canChange: true,
    settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', ...settings } as DishAiAutomation, ...over,
  });
  const words = AI_AUTOMATION_GETTING_PAID_WORDS;
  const select = `<select ${AI_AUTOMATION_REMINDS_INVOICES_ATTR}="dsh_desk"`;
  const READ: AiAutomationReminderMailboxes = { mailboxes: [
    { slug: 'gmail', address: 'shop@example.com' },
    { slug: 'smtp', address: 'out@example.com', held: 'cannot_send' },
    { slug: 'info', address: 'info@example.com', held: 'not_read' },
  ] };
  /** The block's own words, as the page draws them: the choice's options and the notes under it. */
  const options = (html: string): string[] => [...html.slice(html.indexOf(select), html.indexOf('</select>', html.indexOf(select)))
    .matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)]
    .map((m) => `${m[1]}|${m[3]}|${m[2].includes('selected') ? 'selected' : ''}${m[2].includes('disabled') ? 'disabled' : ''}`);
  const block = (html: string): string => html.slice(html.indexOf('<div class="automation-ai-invoices">'));

  it('a choice under Invoices, Off as a dish starts, each mailbox it reads On from it, one that cannot be chosen saying why', () => {
    const off = renderAiAutomationAnswers(view({}, { reminderMailboxes: READ }));
    expect(off).toContain('<p class="automation-ai-panel-title">Invoices</p>');
    expect(off).toContain(`<span>${e(words.setting)}</span>`);
    expect(off).toContain(`${select}>`);
    expect(options(off)).toEqual([
      '|Off|selected',
      'gmail|On, from shop@example.com|',
      'smtp|On, from out@example.com (cannot send)|disabled',
      'info|On, from info@example.com (replies go unread)|disabled',
    ]);
    expect(off).toContain(e(`${words.setting_note} ${words.from_note}`));
    expect(block(off)).not.toContain('automation-ai-note--error');
    // On from a mailbox it reads: that one chosen, and the others as they were.
    const on = renderAiAutomationAnswers(view({ reminds_invoices: { from: 'gmail' } }, { reminderMailboxes: READ }));
    expect(options(on).slice(0, 2)).toEqual(['|Off|', 'gmail|On, from shop@example.com|selected']);
  });

  it('a mailbox that holds the one chosen says why, and Off can still be chosen; none it reads can send: Off, and why', () => {
    const held = renderAiAutomationAnswers(view({ reminds_invoices: { from: 'info' } }, { reminderMailboxes: READ }));
    expect(options(held)).toContain('info|On, from info@example.com (replies go unread)|selected');
    expect(held).toContain(`<p class="automation-ai-note automation-ai-note--error">${e(words.held.not_read)}</p>`);
    expect(held).toContain(`${select}>`);
    const smtp = renderAiAutomationAnswers(view({ reminds_invoices: { from: 'smtp' } }, { reminderMailboxes: READ }));
    expect(smtp).toContain(e(words.held.cannot_send));
    const none: AiAutomationReminderMailboxes = { mailboxes: READ.mailboxes.slice(1) };
    const stuck = renderAiAutomationAnswers(view({}, { reminderMailboxes: none }));
    expect(stuck).toContain(`${select} disabled>`);
    expect(stuck).toContain(`<p class="automation-ai-note automation-ai-note--error">${e(words.no_mailbox)}</p>`);
    // No mailbox it reads at all: the same.
    expect(renderAiAutomationAnswers(view({}, { reminderMailboxes: { mailboxes: [] } }))).toContain(e(words.no_mailbox));
  });

  it('while the mailboxes are read, or when they cannot be: says so, Off only, and the one chosen still named', () => {
    const reading = renderAiAutomationAnswers(view({}, { reminderMailboxes: 'reading' }));
    expect(reading).toContain(e(words.reading));
    expect(reading).toContain(`${select} disabled>`);
    expect(reading).not.toContain(e(words.no_mailbox));
    const gone = renderAiAutomationAnswers(view({ reminds_invoices: { from: 'gmail' } }, { reminderMailboxes: 'unavailable' }));
    expect(gone).toContain(e(words.unreadable));
    expect(options(gone)).toEqual(['|Off|', 'gmail|On, from gmail|selected']);
    expect(gone).toContain(`${select}>`);
    // A page that cannot read them at all reads as unreadable.
    expect(renderAiAutomationAnswers(view({}))).toContain(e(words.unreadable));
  });

  it('another automation reminds instead: says which, only while this one is on', () => {
    const on = renderAiAutomationAnswers(view({ reminds_invoices: { from: 'gmail' } }, { reminderMailboxes: READ, remindedBy: 'Front desk' }));
    expect(on).toContain(e(words.reminded_by('Front desk')));
    const off = renderAiAutomationAnswers(view({}, { reminderMailboxes: READ, remindedBy: 'Front desk' }));
    expect(off).not.toContain(e(words.reminded_by('Front desk')));
  });

  it('what a client reads: each of its reminders as it goes, in its voice, with its AI line', () => {
    const html = renderAiAutomationAnswers(view({}, { reminderMailboxes: READ }));
    expect(html).toContain(`<summary>${e(words.text)}</summary>`);
    expect(html).toContain(e(words.text_note));
    for (const reminder of [1, 2, 3]) {
      const sample = aiAutomationPaymentReminderSample(reminder);
      expect(html).toContain(e(sample.subject));
      expect(html).toContain(e(`${sample.body}\n\nWritten by our AI assistant.`));
    }
    expect(html).toContain(e('[their name]'));
    // The owner's voice and line: "me", and theirs; a line turned off, none.
    const own = renderAiAutomationAnswers(view({ voice: { speaks_for: 'owner', ai_line: 'Sent by my assistant.' } }, { reminderMailboxes: READ }));
    expect(own).toContain(e(`${aiAutomationPaymentReminderSample(2, 'owner').body}\n\nSent by my assistant.`));
    expect(own).toContain(e('let me know'));
    const bare = renderAiAutomationAnswers(view({ voice: { speaks_for: 'business', ai_line: '' } }, { reminderMailboxes: READ }));
    expect(bare).not.toContain('Written by our AI assistant.');
  });

  it('held while the page writes or the owner cannot change it; a paid-documents automation has none', () => {
    expect(renderAiAutomationAnswers(view({ reminds_invoices: { from: 'gmail' } }, { reminderMailboxes: READ, busy: true })))
      .toContain(`${select} disabled>`);
    expect(renderAiAutomationAnswers(view({}, { reminderMailboxes: READ, canChange: false }))).toContain(`${select} disabled>`);
    expect(renderAiAutomationAnswers(view({}, { works: 'paid_documents', reminderMailboxes: READ })))
      .not.toContain(AI_AUTOMATION_REMINDS_INVOICES_ATTR);
  });

  it('on from a mailbox sends the whole setting with it; Off takes it away, keeping the rest', () => {
    const current = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', follows_up: true } as DishAiAutomation;
    expect(nextAiAutomation(current, { kind: 'reminds-invoices', from: 'gmail' })).toEqual({ ...current, reminds_invoices: { from: 'gmail' } });
    expect(nextAiAutomation({ ...current, reminds_invoices: { from: 'gmail' } }, { kind: 'reminds-invoices', from: 'info' }))
      .toEqual({ ...current, reminds_invoices: { from: 'info' } });
    expect(nextAiAutomation({ ...current, reminds_invoices: { from: 'gmail' } }, { kind: 'reminds-invoices', from: undefined }))
      .toEqual(current);
  });
});

describe('D-410 slice 12c, its fourth part — a mail automation\'s errands, on its page (ruling 30)', () => {
  const view = (settings: Partial<DishAiAutomation>, over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
    dish_id: 'dsh_desk', called: 'Support desk', models: [], open: null, busy: false, canChange: true,
    settings: { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', ...settings } as DishAiAutomation, ...over,
  });
  const box = `${AI_AUTOMATION_HANDLES_ERRANDS_ATTR}="dsh_desk"`;

  it('a box under Errands, off as a dish starts, its note naming what on and off do', () => {
    const off = renderAiAutomationAnswers(view({}));
    expect(off).toContain('Errands');
    expect(off).toContain(`<input type="checkbox" ${box}>`);
    expect(off).toContain('<span>Handle bills and renewals</span>');
    expect(off).toContain(e('On, it asks you about each bill and renewal the Bills and Subscriptions packs record'));
    expect(off).toContain(e('Off, they stay in your commitments, with their reminders.'));
    expect(renderAiAutomationAnswers(view({ handles_errands: true }))).toContain(`<input type="checkbox" ${box} checked>`);
  });

  it('held while the page writes or the owner cannot change it; a paid-documents automation has none', () => {
    expect(renderAiAutomationAnswers(view({}, { busy: true }))).toContain(`<input type="checkbox" ${box} disabled>`);
    expect(renderAiAutomationAnswers(view({ handles_errands: true }, { canChange: false }))).toContain(`${box} checked disabled>`);
    expect(renderAiAutomationAnswers(view({}, { works: 'paid_documents' }))).not.toContain(AI_AUTOMATION_HANDLES_ERRANDS_ATTR);
  });

  it('on sends the whole setting with it on; off takes it away, keeping the rest', () => {
    const current = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', playbook: 'sales' } as DishAiAutomation;
    expect(nextAiAutomation(current, { kind: 'handles-errands', on: true })).toEqual({ ...current, handles_errands: true });
    expect(nextAiAutomation({ ...current, handles_errands: true }, { kind: 'handles-errands', on: false })).toEqual(current);
  });
});

describe('D-410 slice 12e, its fifth part — an email automation\'s tenants\' setting, kept whole (rulings 32 and 34)', () => {
  it('sends the whole setting with the rest of the dish\'s; none takes it away, keeping the rest', () => {
    const current = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', follows_up: true } as DishAiAutomation;
    const setting = { contractors: { plumbing: { name: 'Joe\'s Plumbing', email: 'joe@plumbing.example' } },
      rent: { from: 'gmail', currency: 'GBP' } };
    expect(nextAiAutomation(current, { kind: 'tenant-requests', setting })).toEqual({ ...current, tenant_requests: setting });
    // Another replaces it whole: nothing of the one before is kept.
    expect(nextAiAutomation({ ...current, tenant_requests: setting }, { kind: 'tenant-requests', setting: {} }))
      .toEqual({ ...current, tenant_requests: {} });
    // Strictly: the key itself goes, not only its value.
    expect(nextAiAutomation({ ...current, tenant_requests: setting }, { kind: 'tenant-requests', setting: undefined }))
      .toStrictEqual(current);
  });
});

