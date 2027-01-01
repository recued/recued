import { counted } from '@recued/ui-shared';
import {
  CASE_STEP_LABELS, REMINDER_TEXT_MAX, type CaseMilestone, type AutomationHistoryPage, type Dish, type DishReview, type DishAiAutomation, type PromptScheduleUpdate, type RecipeDefinition,
} from '@recued/contracts';
import { caseLinkPattern, runLinkIssue, runLinkPattern, type RunLinkOutcome } from '@recued/warehouse-events';
import { dishChangeComplete } from './dish-starts.js';
import { flowTimer, parentStop, selectedSchedule, selectedTimer, startStep, startLabel } from './flow-starts.js';
import { readFlowSource, type FlowCall, type FlowSource } from './flow-model.js';
import type { EmailStart } from './flow-email-step.js';

export interface FlowChange {
  starts?: DishReview;
  reminder?:'day'|'two_days';
  readOnly?:boolean;
  title: string;
  lines: string[];
  confirm: string;
  apply(): Promise<string>;
}

export const changed = () => new Error('This flow changed. Close this window, refresh and review it again.');
export const requireCurrent = async (call: FlowCall, source: FlowSource) => {
  const fresh = await readFlowSource(source.target, call, source.timeZone);
  if (!fresh || source.recipeId !== fresh.recipeId || source.dish?.dish_id !== fresh.dish?.dish_id
    || fresh.name !== source.name || fresh.enabled !== source.enabled) throw changed();
  return fresh;
};

/** Only apply a reviewed, minimal change to the settings that were on screen. The server rechecks
 * the original inside updateDish, after any record-start warning or concurrent owner edit. */
export const writeAI = async (call: FlowCall, source: FlowSource, patch: Partial<DishAiAutomation>, guard?:import('@recued/contracts').VersionGuard) => {
  const dish = source.dish;
  const was = dish?.ai_automation;
  if (!dish || !was?.switched_over) throw changed();
  const fresh = await requireCurrent(call, source);
  if (JSON.stringify(was) !== JSON.stringify(fresh.dish?.ai_automation)) throw changed();
  const next = { ...was, ...patch };
  if ((next.booking?.allowed_days && fresh.limits?.booking_days !== true)
      || (next.draft_only && fresh.limits?.draft_only !== true)) throw changed();
  if (guard && patch.case_alerts && (fresh.warnings.length || fresh.triggers.some(t=>t.enabled &&
      [...(was.case_alerts??[]),...patch.case_alerts!].some(a=>t.pattern===caseLinkPattern(dish.dish_id,a.on))))) throw changed();
  const response = await call('dishes.update', { dish_id: dish.dish_id, ai_automation: next,
    expected_ai_automation: was,...(guard && {expected_playbook:guard}) },{replay:false});
  if (response.dish.dish_id !== dish.dish_id) throw changed();
  return 'AI settings saved. The flow now shows the latest rules.';
};

export const updatePrompt = async (call: FlowCall, source: FlowSource, patch: Pick<PromptScheduleUpdate, 'prompt' | 'notify_on_done'>) => {
  if (!source.prompt) throw changed();
  const row = await call('chat.schedule.update', { schedule_id: source.prompt.schedule_id,
    expected_revision: source.prompt.revision, ...patch });
  if (row?.schedule_id !== source.prompt.schedule_id) throw changed();
  return 'Saved for future prompts. Earlier conversations are unchanged.';
};

// A dish can acquire a new rule (or a longer pause) while the owner
// reviews the change. Only the server can check the revision at write time.
const reviewSwitch = async (call: FlowCall, source: FlowSource, dish: Dish): Promise<FlowChange> => {
  const dish_id = dish.dish_id;
  const enabled = !dish.enabled;
  const request = { dish_id, action: enabled ? 'resume' : 'pause' } as const;
  const { dishes, review, automation_limits } = await call('dishes.list', { review: request });
  const current = dishes.find(row => row.dish_id === dish_id);
  if (!current || current.recipe_id !== dish.recipe_id || current.name !== dish.name || current.enabled !== dish.enabled
      || (current.enabled && current.ai_automation?.switched_over)) throw changed();
  // A server before 26.12.26 gives no review, but it does pause and resume.
  const plain = !review && !automation_limits;
  if (!plain && (!review?.revision || review.dish_id !== dish_id || review.action !== request.action)) {
    throw new Error('This server could not verify the starts. Refresh or update the server and try again.');
  }
  const recipe = source.recipe?.metadata.name || dish.recipe_id;
  return {
    title: enabled ? 'Resume all starts?' : 'Pause this dish?',
    lines: [dish.name && dish.name !== recipe ? `${dish.name} · ${recipe}` : recipe,
      enabled ? 'This can end timed pauses early and restart rules stopped after failures.'
        : 'Automatic starts will stop. Work already in progress can continue.'],
    ...(review && { starts: review }),
    confirm: enabled ? 'Resume all' : 'Pause dish',
    async apply() {
      await call('dishes.update', { dish_id, enabled, ...(review && { expected_starts_revision: review.revision }) }, { replay: false });
      // A switch may have saved even when an individual rule could not follow.
      const after = await call('dishes.list', { review: request }).catch(() => null);
      const saved = after?.dishes.find(row => row.dish_id === dish_id);
      if (!review ? saved?.enabled !== enabled
        : !after?.review || after.review.dish_id !== dish_id || !dishChangeComplete(review, saved, after.review)) {
        throw new Error('The dish was saved. Check its current starts before making another change.');
      }
      return enabled ? 'Resumed.' : 'Paused.';
    },
  };
};

const reviewTimer = (call: FlowCall, source: FlowSource): FlowChange => {
  const timer = selectedTimer(source);
  const dish_id = timer?.dish_id;
  if (!timer || !dish_id || source.dish?.dish_id !== dish_id || parentStop(source)) throw changed();
  const expected_switch_revision = timer.switch_revision;
  if (!expected_switch_revision) throw new Error('This server cannot verify a timer review. Open Auto-run to check the timer.');
  const info = flowTimer(source, timer);
  if (!info.canToggle) throw changed();
  const enabled = info.toggleTo;
  const action = timer.auto_disabled ? 'Re-arm' : info.action;
  return {
    title: `${action} this timer?`, confirm: `${action} now`,
    lines: [[source.name, info.cadence, info.zone].filter(Boolean).join(' · '),
      ...(timer.auto_disabled ? [`Stopped after ${counted(timer.consecutive_failures, 'failure')}.`, timer.last_failure_reason || ''].filter(Boolean) : []),
      enabled ? 'This clears the failure count and allows future checks under the saved settings.'
        : 'Only this timer will pause. Work in progress can continue.'],
    async apply() {
      const current = await requireCurrent(call, source);
      const now = selectedTimer(current);
      if (parentStop(current) || !now || now.dish_id !== dish_id || now.switch_revision !== expected_switch_revision
          || now.enabled !== timer.enabled || now.auto_disabled !== timer.auto_disabled
          || now.consecutive_failures !== timer.consecutive_failures || !flowTimer(current, now).canToggle) throw changed();
      const { entry } = await call('auto_run.update', { dish_id, enabled, expected_switch_revision }, { replay: false });
      const after = await readFlowSource(source.target, call, source.timeZone).catch(() => null);
      const saved = after && selectedTimer(after);
      if (!after || !saved || parentStop(after) || after.dish?.dish_id !== dish_id || after.enabled !== enabled
          || !entry?.switch_revision || saved.switch_revision !== entry.switch_revision
          || [entry, saved].some(row => row.dish_id !== dish_id || row.recipe_id !== timer.recipe_id || row.enabled !== enabled
            || (enabled && row.auto_disabled))) {
        throw new Error('The timer may have changed. Refresh to check its current state before trying again.');
      }
      return !enabled ? 'Timer paused.' : timer.auto_disabled ? 'Timer re-armed.' : 'Timer resumed.';
    },
  };
};

export const pauseChange = async (call: FlowCall, source: FlowSource): Promise<FlowChange> => {
  const { prompt, target: { section, id }, dish } = source;
  const ai = section === 'dishes' && dish?.enabled && dish.ai_automation?.switched_over;
  const enable = !source.enabled;
  if (section === 'dishes' && !ai) {
    if (!dish || dish.dish_id !== id) throw changed();
    return reviewSwitch(call, source, dish);
  }
  if (parentStop(source) || selectedSchedule(source)?.timed_pause?.pending) throw changed();
  if (section === 'auto-run') return reviewTimer(call, source);
  const action = enable ? 'Resume' : 'Pause';
  const scope = ai ? 'AI on this automation' : prompt ? 'this prompt' : 'this start rule';
  return {
    title: `${action} ${scope}?`, confirm: `${action} now`,
    lines: [source.name, ...(!ai && !prompt ? [startLabel(startStep(source))] : []), enable ? 'Future events can start work again under the saved settings.'
      : 'This holds new work. Review any actions already in progress separately.',
      ...(ai ? ['This changes the AI pause only. Take over a specific case to withdraw its waiting requests.'] : []),
    ],
    async apply() {
      if (ai) {
        await writeAI(call, source, { paused: !enable });
        return enable ? 'AI resumed under the saved rules.' : 'AI paused. Existing requests can still need your attention.';
      }
      const current = await requireCurrent(call, source);
      if (parentStop(current)) throw changed();
      if (prompt) {
        const saved = await call(enable ? 'chat.schedule.resume' : 'chat.schedule.pause',
          { schedule_id: id, expected_revision: prompt.revision });
        if (saved?.enabled !== enable) throw changed();
      } else if (section === 'schedules') {
        const row = current.schedules.find(s => s.schedule_id === id);
        if (!row || row.enabled === enable || row.timed_pause?.pending
            || JSON.stringify(row) !== JSON.stringify(selectedSchedule(source))) throw changed();
        const { schedule } = await call('schedules.update', { schedule_id: id, enabled: enable }, { replay: false });
        if (schedule?.schedule_id !== id || schedule.dish_id !== row.dish_id || schedule.enabled !== enable) throw changed();
      } else if (section === 'triggers') {
        const row = current.triggers.find(t => t.trigger_id === id);
        if (!row || row.enabled === enable
            || JSON.stringify(row) !== JSON.stringify(source.triggers.find(t => t.trigger_id === id))) throw changed();
        const { trigger } = await call('triggers.update', { trigger_id: id, enabled: enable }, { replay: false });
        if (trigger?.trigger_id !== id || trigger.dish_id !== row.dish_id || trigger.enabled !== enable) throw changed();
      } else throw changed();
      return enable ? 'Resumed.' : 'Paused.';
    },
  };
};

export const caseChange = (call: FlowCall, source: FlowSource, page: AutomationHistoryPage, name: string): FlowChange => {
  const { case_id, automation_id, updated_at, life } = page.current;
  const back = life.handed_over;
  return { title: back ? 'Hand this case back?' : 'Take over this case?', confirm: back ? 'Hand back' : 'Take over',
    lines: [name, back ? 'Recued can work the latest unanswered message again. Withdrawn requests stay withdrawn.'
      : 'Withdraw waiting requests and queued messages in this case. Waiting replies stay in Chat as drafts for you to send.',
      'Other cases are unchanged.'],
    async apply() {
      if (automation_id !== source.dish?.dish_id) throw changed();
      const now = await call('ai_automation.case.history', { case_id, automation_id });
      if (!now || now.current.case_id !== case_id || now.current.automation_id !== automation_id
        || now.current.updated_at !== updated_at || now.current.life.handed_over !== back || now.current.life.closed
        || now.pending !== page.pending || JSON.stringify(now.current.waiting) !== JSON.stringify(page.current.waiting)) throw changed();
      if (back) {
        const result = await call('ai_automation.case.hand_back', { case_id });
        return result.working_newest ? 'Handed back. Recued is checking the latest message.' : 'Handed back. No message needs an answer.';
      }
      const result = await call('ai_automation.case.take_over', { case_id });
      return `You have this case. Requests withdrawn · ${result.withdrawn}. Drafts kept · ${result.drafts}. Queued messages withdrawn · ${result.dropped}.`;
    },
  };
};

export const branchChange = (call: FlowCall, source: FlowSource, target: Dish, outcome: RunLinkOutcome | { milestone: CaseMilestone }): FlowChange => {
  const from = source.dish;
  if (!from || source.warnings.length || !target.enabled) throw changed();
  const check = (current: FlowSource) => {
    const to = current.dishes.find(d => d.dish_id === target.dish_id);
    if (!to || current.warnings.length || JSON.stringify(to) !== JSON.stringify(target)) throw changed();
    if (typeof outcome === 'object' && JSON.stringify(current.dish?.ai_automation) !== JSON.stringify(from.ai_automation)) throw changed();
    const issue = runLinkIssue(from, to, outcome, current.triggers);
    if (issue) throw new Error(issue);
  };
  check(source);
  const label = outcome === 'completed' ? 'succeeds' : 'fails or is refused';
  return { title: 'Connect these automations?', confirm: 'Connect automations',
    lines: typeof outcome === 'object' ? [
      `${CASE_STEP_LABELS[outcome.milestone]} in “${source.name}” → start “${target.name || target.recipe_id}”.`,
      'The next automation receives the case ID and event. It uses its own settings and may run without asking.',
    ] : [`When a run of “${source.name}” ${label}, start “${target.name || target.recipe_id}”.`,
      'This applies to all starts of the first automation. The next one gets the run result and ID.',
      'The case can still be open. The next automation uses its own settings and approval checks.'],
    async apply() {
      check(await requireCurrent(call, source));
      const { trigger } = await call('triggers.create', {
        recipe_id: target.recipe_id, publisher_id: target.publisher_id, dish_id: target.dish_id, after_dish_id: from.dish_id,
        pattern: runLinkPattern(from, outcome), enabled: true,
      });
      if (trigger.dish_id !== target.dish_id || trigger.pattern !== runLinkPattern(from, outcome)) throw changed();
      return 'Connected. Open the new branch to review or pause its rule.';
    },
  };
};

/** Which email started the notice, by its subject and with the way to it. It can be gone by then. */
const EMAIL = 'context.event.payload.record.fact.email';
const emailSteps: RecipeDefinition['steps'] = [
  { id: 'email', op: 'core.mail.get', args: { slug: `{{${EMAIL}.slug}}`, record_id: `{{${EMAIL}.record_id}}` } },
  { id: 'subject', transform: 'default', value: '{{step.email.record.hot_fields.subject}}', fallback: '(no subject)' },
  { id: 'text', transform: 'truncate', input: '{{config.message}}\nEmail: {{step.subject}}', max_length: REMINDER_TEXT_MAX },
  { id: 'mailbox', transform: 'url_encode', input: `{{${EMAIL}.slug}}` },
  { id: 'address', transform: 'url_encode', input: `{{${EMAIL}.record_id}}` },
];

/** A private, inert local recipe. The text stays in a setting, never in the template or in the run event.
 * Nothing is subscribed until the final, guarded create. */
export const noticeRecipe = (id: string, minutes: number, email = false): RecipeDefinition => ({
  recipe_id: id, version: 1, ttl: 60,
  metadata: { name: minutes ? 'Follow-up reminder' : email ? 'Email notification' : 'Run notification',
    description: 'A personal follow-up created in Automation.', author: 'kitchen', supported_platforms: [] },
  variables: { message: { type: 'text', label: 'Message' } }, requires: ['notification_send'], prefetch_steps: [],
  steps: [
    ...(email ? emailSteps : []),
    ...(minutes ? [
      { id: 'due', transform: 'date_add', date: 'now', amount: minutes, unit: 'minutes' },
      { id: 'at', transform: 'date_parse', input: '{{step.due}}', require_offset: true, fail_on: '{{step.at}} is_null',
        fail_reason: 'The reminder time could not be calculated.' },
      { id: 'remind', op: 'core.reminder.create', args: { text: email ? '{{step.text}}' : '{{config.message}}', at: '{{step.at}}' } },
    ] : [
      { id: 'notify', op: 'core.notification.send',
        args: { channels: ['in_app'], title: 'Automation', text: email ? '{{step.text}}' : '{{config.message}}',
          link_url: email ? '#data/mail/record/{{step.mailbox}}/{{step.address}}' : null } },
    ]),
    { id: 'card', transform: 'to_summary', fields: [{ label: 'Message', value: '{{config.message}}' },
      ...(email ? [{ label: 'Email', value: '{{step.subject}}' }] : [])] },
  ],
  output: { render: [{ type: 'summary', source: 'step.card' }] },
});

export const noticeChange = (call: FlowCall, source: FlowSource, after: RunLinkOutcome | EmailStart,
  text: string, minutes: number): FlowChange => {
  const from = source.dish;
  if (!from || source.warnings.length) throw changed();
  if (!text.trim() || text.length > 500) throw new Error('Write a message of up to 500 characters.');
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 43_200) throw new Error('Choose a delay of up to 30 days.');
  const email = typeof after === 'object' ? after : undefined;
  const name = `${minutes ? 'Reminder' : 'Notification'} · ${source.name.slice(0, 52)} · ${email ? email.kind.slice(0, 40) : after === 'completed' ? 'Success' : 'Failure'}`;
  const description = minutes ? `Create a reminder due ${minutes} minutes after the follow-up starts. It uses your configured reminder channels.`
    : 'Send an in-app notification in Recued.';
  const review = (current: FlowSource) => {
    if (current.warnings.length) throw changed();
    if (current.dishes.some(dish => dish.name === name && dish.config_overlay.message === text)) {
      throw new Error('This follow-up already exists. Check its settings before adding another.');
    }
  };
  review(source);
  return {
    title: minutes ? 'Add a reminder?' : 'Add a notification?', confirm: 'Add this step',
    lines: email ? [`It comes with ${email.words}.`,
      `Any such email starts it, whether or not “${source.name}” ran before.`,
      description, text, `The subject of the email is added${minutes ? '' : ', with a link to the email'}.`,
      'This saves a local recipe and connects it as a separate automation. Normal approval checks apply.',
    ] : [`After every future run of “${source.name}” that ${after === 'completed' ? 'succeeds' : 'fails or is refused'}.`,
      description, text, 'This saves a local recipe and connects it as a separate automation. Normal approval checks apply. The case may still be open.'],
    async apply() {
      review(await requireCurrent(call, source));
      const recipe = noticeRecipe('flow-' + crypto.randomUUID(), minutes, !!email);
      const saved = await call('recipe.save', { recipe });
      if (!saved.saved || saved.recipe_id !== recipe.recipe_id) throw changed();
      try {
        const { dish } = await call('dishes.create', { recipe_id: saved.recipe_id, publisher_id: 'kitchen',
          name, config_overlay: { message: text }, enabled: true });
        if (dish.recipe_id !== saved.recipe_id || dish.publisher_id !== 'kitchen') throw changed();
        await call('triggers.create', { recipe_id: dish.recipe_id, publisher_id: dish.publisher_id,
          dish_id: dish.dish_id, after_dish_id: from.dish_id, enabled: true,
          ...(typeof after === 'object' ? after.args : { pattern: runLinkPattern(from, after) }) });
      } catch (err) {
        throw new Error(`The local recipe “${saved.name}” was saved. The link could not be confirmed. Refresh and check Automation before retrying. ${err instanceof Error ? err.message : ''}`);
      }
      return `Added “${name}”. Open its branch to review or pause it.`;
    },
  };
};
