/** D-432 §4 — where two of the owner's automations get in each other's way, step by step.
 *
 *  ⛔ A WRONG WARNING IS WORSE THAN A MISSED ONE (D-261 §9.1). Two automations that only read are none, and neither are
 *  two that change different fields of one record: it compares the exact field and, wherever the recipes show it, the exact
 *  record. What they do not show is said as "can", or not at all.
 *
 *  Spec: D-432 §4. */
import type { AutomationConflictKind } from '@recued/contracts';
import { eventPath, matchesPattern, patternsMeet } from '@recued/warehouse-events';

import type { Origin, StepTouch } from './step-touches.js';

/** An event that starts an automation, with what narrows it. */
export interface EventStart {
  readonly pattern: string;
  readonly filter?: Readonly<Record<string, unknown>> | undefined;
}

export interface AutomationTouches {
  readonly automation_id: string;
  readonly recipe_id: string;
  /** The events that start it. */
  readonly events: readonly EventStart[];
  /** A schedule or a timer starts it. */
  readonly clocked: boolean;
  readonly touches: readonly StepTouch[];
  /** D-410 — Recued's AI works the emails of these mailboxes for it, `*` for every one. An email it takes starts no other
   *  automation (`threadWorker`). Absent: it runs its steps. */
  readonly works_mail?: readonly string[];
}

export interface Conflict {
  readonly kind: AutomationConflictKind;
  /** The step of the one asked about, and the other's. Absent: what starts it, or Recued's AI, which does it in no one
   *  step. */
  readonly step_id?: string;
  readonly other_step_id?: string;
  /** What kind of thing: a `StepTouch.thing`. */
  readonly thing: string;
  readonly fields: readonly string[];
  readonly labels?: Readonly<Record<string, string>>;
  /** Both work on the same one, as the recipes show it. Else they can. */
  readonly same: boolean;
  /** One event starts both. */
  readonly together: boolean;
  /** Two automations of one recipe. */
  readonly copies: boolean;
  /** The mailboxes both take, `*` for every one. */
  readonly mailboxes?: readonly string[];
}

/** Whether one event can start both: their patterns meet, and no filter of one rules out the other's. */
export const startTogether = (a: readonly EventStart[], b: readonly EventStart[]): boolean =>
  a.some((x) => b.some((y) => patternsMeet(x.pattern, y.pattern)
    && Object.entries(x.filter ?? {}).every(([path, value]) => !Object.hasOwn(y.filter ?? {}, path) || y.filter![path] === value)));

/** Whether only the other's run starts it: the owner linked the two, so their order is settled. */
const follows = (a: AutomationTouches, b: AutomationTouches): boolean => !a.clocked && a.events.length > 0
  && a.events.every(({ pattern }) => ['completed', 'failed'].some((outcome) => matchesPattern(pattern, eventPath('run', b.recipe_id, b.automation_id, outcome))));

/** What Recued itself keeps by a name: only the same name is the same one, and one it cannot follow is the automation's
 *  own. */
const KEPT = 'core.storage.shared';
const BY_NAME = /^core\.(?:storage\.|data\.enrichment|memory)/u;
/** What Recued keeps itself. Anything else is in an app, under the account an automation signs in with. */
const RECUEDS_OWN = /^(?:core\.(?!crm\.|acct\.)|[^.]*\/)/u;
/** A field that says which one a new record is, by its own name or by what its app calls it ("Deal name"). A link to where
 *  it came from does not: two tasks can come from one email. */
const TELLS_IT_APART = /(?:^|[\s._])(?:name|title|subject|summary|email|phone|uid|number|code)$/iu;
const tellsItApart = (field: string, label: string | undefined): boolean =>
  TELLS_IT_APART.test(label ?? '') || TELLS_IT_APART.test(field.replace(/([a-z\d])([A-Z])/gu, '$1 $2'));

const equal = (a: Origin | undefined, b: Origin | undefined): boolean => a !== undefined && b !== undefined && a.as === b.as;
const met = (a: readonly string[], b: readonly string[]): string[] =>
  a.includes('*') ? [...b] : b.includes('*') ? [...a] : a.filter((one) => b.includes(one));

/** The mailboxes whose new emails, or changed ones, start it. */
const mailStartsOf = (one: AutomationTouches): string[] => [...new Set(one.events.flatMap(({ pattern }) => {
  if (!patternsMeet(pattern, 'data.mail.**')) return [];
  const name = pattern.split('.')[2];
  return [name === undefined || name.includes('*') ? '*' : name];
}))];

/** @param sameAccount whether both sign in with one account where they use the same app. Asked only once two steps on an
 *  app's records meet. Absent: they do. */
export const conflictsBetween = (a: AutomationTouches, b: AutomationTouches, sameAccount: () => boolean = () => true): Conflict[] => {
  const copies = a.recipe_id === b.recipe_id;
  const found: Conflict[] = [];
  if (a.works_mail !== undefined || b.works_mail !== undefined) {
    // Two that Recued's AI runs share a mailbox by a rule of their own, which their pages say (D-410 §7).
    if (a.works_mail !== undefined && b.works_mail !== undefined) return found;
    const [ai, other] = a.works_mail !== undefined ? [a, b] : [b, a];
    const base = { thing: 'core.mail', fields: [], same: true, copies: false } as const;
    const started = met(ai.works_mail!, mailStartsOf(other));
    if (started.length > 0) found.push({ ...base, kind: other === a ? 'gives_way' : 'goes_first', together: true, mailboxes: started });
    // One that looks the emails up by the clock is not held back, and can answer an email the AI answers too.
    const answers = other.touches.find((touch) => touch.does === 'sends'
      && touch.to.some((to) => to.wrote === true && met(ai.works_mail!, [to.mail_in ?? '*']).length > 0));
    if (answers !== undefined) {
      const mailboxes = met(ai.works_mail!, answers.to.flatMap((to) => (to.wrote === true ? [to.mail_in ?? '*'] : [])));
      found.push({ ...base, kind: 'same_person', together: false, mailboxes, ...(other === a ? { step_id: answers.step_id } : { other_step_id: answers.step_id }) });
    }
    return found;
  }
  if (follows(a, b) || follows(b, a)) return found;
  const together = startTogether(a.events, b.events);
  const makes = (automation: AutomationTouches, thing: string): boolean =>
    automation.touches.some((touch) => touch.does === 'makes' && touch.thing === thing);
  /** Whether two steps work on one thing: yes, they can, or no. */
  const sameOne = (s: StepTouch, t: StepTouch): 'yes' | 'can' | 'no' => {
    if (equal(s.which, t.which) && (together || !s.which!.event)) return 'yes';
    // One that the recipe or a setting names is that one alone.
    if ([s.which, t.which].some((which) => which !== undefined && !which.event && which.found !== true)) return 'no';
    // Each works on the record its own event is about: two different events can be about one.
    if (equal(s.which, t.which)) return BY_NAME.test(s.thing) ? 'no' : 'can';
    // One goes over records it looks up. An automation that makes such records looks up its own, and two copies of one
    // recipe, set up apart, each go over theirs.
    return BY_NAME.test(s.thing) || copies || makes(a, s.thing) || makes(b, s.thing) ? 'no' : 'can';
  };
  let account: boolean | undefined;
  const add = (kind: AutomationConflictKind, s: StepTouch, t: StepTouch, fields: readonly string[], same: boolean): void => {
    // One line per step says it, and one per pair for what two copies keep.
    if (found.some((each) => each.kind === kind && (each.step_id === s.step_id && kind !== 'same_field' || copies && kind === 'same_value'))) return;
    if (kind !== 'same_person' && !RECUEDS_OWN.test(s.thing) && !(account ??= sameAccount())) return;
    found.push({
      kind, step_id: s.step_id, other_step_id: t.step_id, thing: s.thing, fields, same, together, copies,
      ...(s.labels !== undefined ? { labels: s.labels } : {}),
    });
  };
  for (const s of a.touches) {
    for (const t of b.touches) {
      // Two copies of one recipe take the same way through it, so each step meets its own twin alone.
      if (copies && s.step_id !== t.step_id) continue;
      if (s.does === 'sends' && t.does === 'sends') {
        if (together && s.to.some((to) => to.event && t.to.some((other) => equal(to, other)))) add('same_person', s, t, [], true);
        continue;
      }
      if (s.thing !== t.thing) continue;
      if (s.does === 'sets' && t.does === 'sets') {
        const one = sameOne(s, t);
        if (one === 'no') continue;
        if (s.thing === KEPT) {
          // Two recipes that keep one value whose name comes from the event, or from what they find, do so by agreement.
          if (copies || s.which!.event === false) add('same_value', s, t, [], true);
          continue;
        }
        const fields = [...s.fields].filter(([name, value]) => {
          if (!t.fields.has(name)) return false;
          const other = t.fields.get(name);
          // Both write the same: nothing for the last one to decide.
          return !(equal(value, other) && (together || value!.event === false));
        }).map(([name]) => name);
        if (fields.length > 0) add('same_field', s, t, fields, one === 'yes');
        continue;
      }
      if (s.does === 'makes' && t.does === 'makes') {
        if (!together || equal(s.which, t.which) || equal(s.once, t.once)) continue;
        const fields = [...s.fields].filter(([name, value]) => tellsItApart(name, s.labels?.[name]) && value?.event === true && equal(value, t.fields.get(name)))
          .map(([name]) => name);
        if (fields.length > 0) add('made_twice', s, t, fields, true);
        continue;
      }
      const uses = (touch: StepTouch): boolean => touch.does === 'reads' || touch.does === 'sets';
      if (equal(s.which, t.which) && (together || s.which!.event === false)) {
        if (s.does === 'removes' && uses(t)) add('takes_away', s, t, [], true);
        if (uses(s) && t.does === 'removes') add('taken_away', s, t, [], true);
      }
    }
  }
  return found;
};
