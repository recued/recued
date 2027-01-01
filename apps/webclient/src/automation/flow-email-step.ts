/** D-444 — "An email is read" in "+ Add a step": an email of a kind the owner named (a mail fact) starts what comes next,
 *  and the start is drawn in the flow of the automation that wrote the email it answers. The email starts it: no run
 *  does, so there is no result to wait for and no loop to look for. */
import {
  compileTriggerSugarEntry, MAIL_FACT_BUILTIN_TYPES, type Dish, type EventTrigger, type ServerRpcRegistry,
} from '@recued/contracts';
import { e, eventTriggerInWords, RunModal } from '@recued/ui-shared';
import { coversStart, type RuleStart } from '@recued/warehouse-events';
import { serializeShellRoute } from '../shell/route.js';
import { oneWordHref } from './email-automation-entry.js';
import { changed, requireCurrent, type FlowChange } from './flow-changes.js';
import { option } from './flow-preview.js';
import type { FlowCall, FlowSource, MailKinds } from './flow-model.js';

/** A server from before D-444 would start it and forget whose flow it belongs to: not offered there. */
export const offersEmailStep = (source: FlowSource): boolean => source.limits?.email_steps === true;

/** A rule's start in words, a kind of email by the owner's name for it. */
export const startInWords = (source: Pick<FlowSource, 'mail'>, rule: Parameters<typeof eventTriggerInWords>[0]): string =>
  RunModal.describeMailFactTrigger(rule, source.mail?.templates ?? null, source.mail?.types) ?? eventTriggerInWords(rule);
export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// ── the form's fields ───────────────────────────────────────────

/** Every such email. No variable can have this name. */
const ALWAYS = '*';
/** Nothing is chosen for the owner: left at "always", an automation that was to start on a yes would start on a no. */
const unchosen = (label: string) => `<option value="" selected disabled>${e(label)}</option>`;
const mailFactsPage = () => serializeShellRoute('data', 'mail_fact');

export const emailFields = ({ types }: MailKinds, dish_id?: string): string => {
  const kinds = (rows: readonly { id: string; name: string }[]) => rows.map(({ id, name }) => option(id, name)).join('');
  return `<p>Do they answer with one word, like Approved? <a href="${oneWordHref(dish_id)}">Set that up on one form</a></p>
    <label>Kind of email<select name="kind" required>${unchosen('Choose a kind')}
    ${types.length ? `<optgroup label="Kinds you made">${kinds(types)}</optgroup>` : ''}
    <optgroup label="Kinds Recued knows">${kinds(MAIL_FACT_BUILTIN_TYPES)}</optgroup></select></label>
    <p data-kind-note hidden></p><div data-kind-when hidden></div><div data-kind-value hidden></div>
    <p>${types.length ? 'Is it another kind of email?' : 'You have not made a kind of email yet.'}
      Say in <a href="${mailFactsPage()}">Data → Mail facts</a> which emails they are and what to read from them.</p>`;
};

/** What the chosen kind is, and that nothing would read it: such a step would wait for ever (`then`: what comes of that). */
export const emailKindNote = ({ types, templates }: MailKinds, type: string, then = 'nothing would start'): string => {
  const spec = RunModal.mailFactTypeOf(type, types);
  const waits = types.some(({ id }) => id === type) && !templates.some(row => row.type === type && row.active !== false);
  return [spec?.description, waits && `No template reads this kind now, so ${then}. Add or switch on a template first.`]
    .filter(Boolean).join(' ');
};

export const emailWhenField = ({ types }: MailKinds, type: string): string =>
  `<label>Only when<select name="variable" required>${unchosen('Choose when')}
    ${option(ALWAYS, 'Always: any such email')}
    ${RunModal.mailFactWhereOptions(types, type).map(({ name, kind }) =>
      option(name, kind === 'complete' ? 'Every required value was read' : RunModal.humanizeFactName(name))).join('')}</select></label>`;

/** What the chosen value must be: a list for a closed one, else what the owner types. */
export const emailValueField = ({ types }: MailKinds, type: string, variable: string): string => {
  const chosen = RunModal.mailFactWhereOptions(types, type).find(({ name }) => name === variable);
  if (!chosen) return '';
  return `<label>Must be${chosen.values
    ? `<select name="value" required>${unchosen('Choose')}${chosen.values.map(value => option(value,
      chosen.kind === 'enum' ? RunModal.humanizeFactName(value) : value === 'true' ? 'Yes' : 'No')).join('')}</select>`
    : `<input name="value" type="${chosen.kind === 'date' ? 'date' : 'text'}" required maxlength="200">`}</label>`;
};

// ── the start ───────────────────────────────────────────────────

export interface EmailStart extends RuleStart {
  /** As `triggers.create` takes it. The server compiles and checks it again. */
  args: Pick<ServerRpcRegistry['triggers.create']['request'], 'on' | 'fields' | 'where'>;
  kind: string;
  words: string;
}

/** The owner's choice as a rule. It watches the value it compares, so an order that was approved is not placed again
 *  when the next email about it comes in. */
export const emailStart = ({ types, templates }: MailKinds, kind: string, variable: string, value: string): EmailStart => {
  const spec = RunModal.mailFactTypeOf(kind, types);
  if (!spec) throw new Error('Choose a kind of email.');
  if (!variable) throw new Error('Choose when it starts.');
  const only = variable === ALWAYS ? '' : variable;
  const args = RunModal.mailFactCreateArgs({ type: kind, template_id: '', where_variable: only, where_value: value,
    fields: only && only !== 'complete' ? [only] : [] }, types);
  if ('error' in args) throw new Error(args.error);
  const rule = compileTriggerSugarEntry(args, [], { mailFactTypes: () => types })?.[0];
  if (!rule) throw new Error('This kind of email cannot start anything. Check it in Data → Mail facts.');
  return { ...rule, args, kind: spec.name, words: startInWords({ mail: { types, templates } }, rule) };
};

// ── the changes ─────────────────────────────────────────────────

const showsIt = (rule: EventTrigger, source: FlowSource) => rule.after_dish_ids?.includes(source.dish!.dish_id) === true;

export const emailBranchChange = (call: FlowCall, source: FlowSource, target: Dish, start: EmailStart): FlowChange => {
  const from = source.dish;
  if (!from || source.warnings.length || !target.enabled) throw changed();
  const name = target.name || target.recipe_id;
  /** Its rule that starts on all of these emails already. Adding a second one would run it twice for one email. */
  const already = (current: FlowSource): EventTrigger | undefined => {
    const to = current.dishes.find(row => row.dish_id === target.dish_id);
    if (!to || current.warnings.length || JSON.stringify(to) !== JSON.stringify(target)) throw changed();
    const own = current.triggers.filter(rule => rule.dish_id === target.dish_id);
    const wider = own.find(rule => coversStart(rule, start));
    const narrower = wider ? undefined : own.find(rule => coversStart(start, rule));
    if (narrower) throw new Error(`“${name}” already starts on some of these emails: ${startInWords(current, narrower)}. With a second start it would run twice for one email. Change that rule instead.`);
    if (wider && showsIt(wider, source)) throw new Error(`“${name}” already starts on such an email, and this flow shows it.`);
    return wider;
  };
  const rule = already(source);
  if (rule) return { title: 'Show this start here?', confirm: 'Show it here',
    lines: [`“${name}” already starts on such an email: ${startInWords(source, rule)}.`,
      'The rule stays as it is. This flow shows it too.',
      ...(rule.enabled ? [] : ['That rule is paused. Resume it in its settings.'])],
    async apply() {
      const now = already(await requireCurrent(call, source));
      if (now?.trigger_id !== rule.trigger_id) throw changed();
      const { trigger } = await call('triggers.update', { trigger_id: now.trigger_id,
        after_dish_ids: [...now.after_dish_ids ?? [], from.dish_id] });
      if (!showsIt(trigger, source)) throw changed();
      return 'This flow now shows that start.';
    },
  };
  return { title: 'Start it on this email?', confirm: 'Add this start',
    lines: [`“${name}” starts on ${start.words}.`,
      `Any such email starts it, whether or not “${source.name}” ran before.`,
      'It receives what was read from the email. It uses its own settings and approval checks.',
      'What you let it do without asking still asks you when Recued cannot confirm who sent the email.'],
    async apply() {
      if (already(await requireCurrent(call, source))) throw changed();
      const { trigger } = await call('triggers.create', { recipe_id: target.recipe_id, publisher_id: target.publisher_id,
        dish_id: target.dish_id, after_dish_id: from.dish_id, ...start.args, enabled: true });
      if (trigger.dish_id !== target.dish_id || !showsIt(trigger, source)) throw changed();
      return 'Added. Open the new branch to review or pause its rule.';
    },
  };
};

/** The way back from "Show it here": the rule itself is paused or removed in its own settings. */
export const emailUnfollowChange = (call: FlowCall, source: FlowSource, trigger_id: string): FlowChange => {
  const find = (current: FlowSource) => {
    const rule = current.triggers.find(row => row.trigger_id === trigger_id);
    if (!current.dish || !rule || !showsIt(rule, current)) throw changed();
    return rule;
  };
  const rule = find(source);
  const name = source.dishes.find(row => row.dish_id === rule.dish_id)?.name || rule.recipe_id;
  return { title: 'Take this out of the flow?', confirm: 'Take it out',
    lines: [`“${name}” still starts on ${startInWords(source, rule)}.`,
      'Only this flow stops showing it. To stop the start itself, pause its rule.'],
    async apply() {
      const now = find(await requireCurrent(call, source));
      const { trigger } = await call('triggers.update', { trigger_id,
        after_dish_ids: now.after_dish_ids!.filter(id => id !== source.dish!.dish_id) });
      if (showsIt(trigger, source)) throw changed();
      return 'This flow no longer shows that start. Its rule is unchanged.';
    },
  };
};
