import {
  isMailFactEventPattern, type AiAutomationWhatItDoes, type AutomationConflict, type AutoRunStatusEntry, type Conn, type DishLastRun, type DishListRow, type EventTrigger,
  type MailFactTypeSpec, type PromptSchedule, type RecipeDefinition, type ServerRpcRegistry, type ServerSchedule,
} from '@recued/contracts';
import { formatClientDateTime, type RunModal } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import { serverLacksMethod } from '../shell/rpc-error-copy.js';
import { promptScheduleHref, readPromptSchedules } from './prompt-search.js';

export type FlowCall = Conn<ServerRpcRegistry>;
const sections = ['dishes', 'triggers', 'schedules', 'auto-run', 'prompts'] as const;
export type FlowSection = typeof sections[number];
export interface FlowTarget { section: FlowSection; id: string; caseId?: string; rule?: string; today?: boolean }
export const ruleHref = (id:string,rule:string,today=false) =>
  serializeShellRoute('automation','flow','dishes',id,'rules',rule,today?'today':undefined);
export const caseHref = (id:string, caseId:string, today=false):string =>
  serializeShellRoute('automation','flow','dishes',id,'cases',caseId,today?'today':undefined);
export const flowHref = (section: FlowSection, id: string): string => serializeShellRoute('automation', 'flow', section, id);
export const flowTarget = (segments: readonly string[]): FlowTarget | undefined => {
  const [token, kind, id] = segments;
  const section = sections.find(name => name === kind);
  if (token==='flow' && section==='dishes' && id && (segments[3]==='cases'||segments[3]==='rules') && segments[4] &&
      (segments.length===5 || segments.length===6 && segments[5]==='today')) {
    return {section,id,...(segments[3]==='rules'?{rule:segments[4]}:{caseId:segments[4]}),today:segments.length===6};
  }
  return token === 'flow' && section && id && segments.length === 3 ? { section, id } : undefined;
};
export const settingsLink = (section: FlowSection, id: string): FlowLink => ({
  label: section === 'dishes' ? 'Automation details' : section === 'prompts' ? 'Prompt settings' : 'Rule settings',
  href: section === 'prompts' ? promptScheduleHref(id) : serializeShellRoute('automation', section, id),
});

export interface FlowLink { label: string; href: string }
export interface FlowStep {
  /** Stable local identity within the current plan or recorded run. */
  key?: string;
  /** A start can be held by a parent, a pause or a failure stop. */
  blocked?: boolean;
  timing?: string;
  role?: 'start' | 'check' | 'job' | 'permission' | 'related' | 'connections' | 'setup' | 'decision' | 'case-options' | 'instruction' | 'notification';
  rule?: import('@recued/contracts').RehearsalTarget;
  title: string;
  text: string;
  tag?: string;
  tone?: 'done' | 'waiting' | 'stop' | 'next';
  facts?: string[];
  links?: FlowLink[];
  at?: number;
  /** Alternative paths from this step, never an ordered list of work. */
  paths?: FlowStep[];
  /** D-432 — what another automation does with the same thing, each with the way to it. */
  meets?: Array<{ text: string; links: FlowLink[] }>;
  /** D-444 — the rule of an email that this flow shows (`EventTrigger.after_dish_ids`). */
  follows?: string;
}
export interface Flow {
  result?: { title: string; text: string; tone?: FlowStep['tone']; at: number; href: string };
  title: string;
  note: string;
  steps: FlowStep[];
  warnings: string[];
}
/** The kinds of email the owner made, and the templates that read them. */
export interface MailKinds {
  types: readonly MailFactTypeSpec[];
  templates: readonly RunModal.RunModalMailFactTemplate[];
}
export const readMailKinds = async (call: FlowCall): Promise<MailKinds> => {
  const [{ types }, { templates }] = await Promise.all([
    call('mail_fact.type.list', undefined), call('mail_fact.template.list', undefined)]);
  return { types, templates };
};
export interface FlowSource {
  /** Read when a rule on this page starts on an email. Absent, a kind is named after its id. */
  mail?: MailKinds;
  target: FlowTarget;
  name: string;
  enabled: boolean;
  dish?: DishListRow;
  /** Its newest run. */
  last?: DishLastRun;
  timeZone?: string;
  prompt?: PromptSchedule;
  recipe?: RecipeDefinition;
  recipeId?: string;
  dishes: DishListRow[];
  schedules: ServerSchedule[];
  triggers: EventTrigger[];
  timers: AutoRunStatusEntry[];
  what?: AiAutomationWhatItDoes;
  conflicts?: readonly AutomationConflict[];
  limits?: import('@recued/contracts').AutomationDeskLimits;
  warnings: string[];
}
export const when = (at: number): string => formatClientDateTime(at);
export const words = (id: string): string => id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ').trim()
  .replace(/^./, first => first.toUpperCase());

/** Load one definition, only when opened. A missing list must never turn into a claim that no rule exists. */
export const readFlowSource = async (target: FlowTarget, call: FlowCall, timeZone?: string): Promise<FlowSource | null> => {
  const { section, id } = target;
  const warnings: string[] = [];
  if (section === 'prompts') {
    const prompt = readPromptSchedules(await call('chat.schedules.list', {})).find(row => row.schedule_id === id);
    return prompt ? { target, prompt, name: prompt.title, enabled: prompt.enabled, dishes: [], schedules: [],
      triggers: [], timers: [], warnings } : null;
  }
  const attempt = async <T>(read: Promise<T>, label: string): Promise<T | undefined> => {
    try { return await read; } catch { warnings.push(`Could not read ${label}. Refresh to try again.`); return undefined; }
  };
  const [rows, events, times, timers] = await Promise.all([
    call('dishes.list', {}), attempt(call('triggers.list', undefined), 'event rules'),
    attempt(call('schedules.list', {}), 'schedules'), attempt(call('auto_run.list', undefined), 'timers'),
  ]);
  const dishes = rows.dishes;
  const triggers = events?.triggers ?? [];
  const schedules = times?.schedules ?? [];
  const entries = timers?.entries ?? [];
  const rule = section === 'triggers' ? triggers.find(row => row.trigger_id === id)
    : section === 'schedules' ? schedules.find(row => row.schedule_id === id)
    : section === 'auto-run' ? entries.find(row => (row.dish_id ?? row.recipe_id) === id) : undefined;
  const dish = dishes.find(row => row.dish_id === (section === 'dishes' ? id : rule?.dish_id));
  if (section === 'dishes' ? !dish : !rule) {
    if (warnings.length && section !== 'dishes') throw new Error(warnings.join(' '));
    return null;
  }
  const recipeId = (rule ?? dish)!.recipe_id;
  if (rule?.dish_id && !dish) throw new Error('The dish for this rule could not be verified. Refresh to check again.');
  if (dish && rule && dish.recipe_id !== recipeId) return null;
  /** A server that cannot compare automations has nothing to say of them. */
  const conflicts = async (dish_id: string): Promise<readonly AutomationConflict[] | undefined> => {
    try {
      const { automations } = await call('dishes.conflicts', { dish_id });
      return automations.find(row => row.dish_id === dish_id)?.conflicts;
    } catch (cause) {
      if (!serverLacksMethod(cause) && (cause as { code?: unknown } | null)?.code !== 'not_configured')
        warnings.push('Could not check whether another automation works on the same things. Refresh to try again.');
      return undefined;
    }
  };
  const byEmail = triggers.some(row => isMailFactEventPattern(row.pattern)
    && (row.trigger_id === id || (!!row.dish_id && row.dish_id === dish?.dish_id) || !!row.after_dish_ids?.length));
  const [definition, info, met, mail] = await Promise.all([
    attempt(call('recipe.get', { recipe_id: recipeId }), 'the recipe'),
    dish?.ai_automation && attempt(call('ai_automation.what_it_does', { automation_id: dish.dish_id }), 'the current permissions'),
    dish && conflicts(dish.dish_id),
    byEmail ? readMailKinds(call).catch(() => undefined) : undefined,
  ]);
  const recipe = definition?.recipe?.recipe;
  const what = info?.automation_id === dish?.dish_id ? info : undefined;
  if (info && !what) warnings.push('The permissions did not match this automation. Refresh to try again.');
  if (definition && (!recipe || recipe.recipe_id !== recipeId)) warnings.push('The recipe is no longer available.');
  const actual = recipe?.recipe_id === recipeId ? recipe : undefined;
  const name = dish?.name || what?.name || actual?.metadata.name || words(recipeId);
  const last = dish && rows.last_runs?.[dish.dish_id];
  return { target, name, recipeId, dishes, schedules, triggers, timers: entries, warnings, ...(timeZone && { timeZone }),
    ...(rows.automation_limits && { limits: rows.automation_limits }), ...(mail && { mail }),
    enabled: dish?.enabled !== false && !(dish?.ai_automation?.switched_over && dish.ai_automation.paused)
      && rule?.enabled !== false && !(rule && 'auto_disabled' in rule && rule.auto_disabled)
      && !(rule && 'timed_pause' in rule && rule.timed_pause?.pending),
    ...(dish && { dish }), ...(last && { last }), ...(actual && { recipe: actual }), ...(what && { what }), ...(met?.length && { conflicts: met }) };
};
