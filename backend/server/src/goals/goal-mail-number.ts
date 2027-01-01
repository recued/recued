/** D-444 §4.2 — a goal and the emails of one kind: its number counted from what Recued has read from them (D-315), and
 *  whether one that just came in is one it waits for. Counted anew each time, from what is stored: an email
 *  that is read again, by a template its owner put right, counts as it then says.
 *
 *  ⛔ Only what others wrote. The owner's own emails, and those Recued sends for them, are left out before anything is put
 *  together, or a goal could raise its own number.
 *  ⛔ Never lower for what is missing. A mailbox that is behind makes the reading incomplete, what could not be read stands
 *  beside the number, and what a deleted email said is kept as one more of the thing's emails (`GoalCounted`). */

import { createHash } from 'node:crypto';

import {
  assetDateAt, calendarDayMs, collectionSourceFreshnessOf, goalAmountText, goalMailProblem, goalMailRule, goalMailSays, goalMailTypeOf, goalMailWords,
  matchesTriggerDispatchFilter, zonedWallClockToEpochMs,
  type GoalMailChoices, type GoalMailKind, type GoalMailNumber, type GoalReading, type MailFactEmailRef, type MailFactTypeSpec, type MailFactValue,
} from '@recued/contracts';
import type { WarehouseEvent } from '@recued/warehouse-events';

import type { MailCollection } from '../collections/mail/mail-collection.js';
import { foldThing, identitiesDisagree, type FoldedThing, type ThingFoldFact } from '../mail-facts/thing-fold.js';
import type { MailFactStore, StoredMailFact } from '../storage/mail-fact-store.js';
import { isFromOthers, ownAddresses } from './goal-replies.js';
import type { GoalCounted } from './goal-store.js';

const DAY = 86_400_000;
/** The most emails whose writer is remembered. */
const WRITERS_MAX = 20_000;

export interface GoalMailNumberDeps {
  /** Nothing where this server reads no facts. */
  readonly facts: () => Pick<MailFactStore, 'factRecordsSince' | 'listCustomTypes' | 'listTemplates' | 'getThing' | 'emailMovedTo' | 'factsState'> | undefined;
  readonly mailboxes: () => readonly Pick<MailCollection, 'slug' | 'accountEmail' | 'receiveCapable' | 'health' | 'get'>[];
  readonly timeZone: () => string;
  readonly now: () => number;
}

/** What it is at, without when it was read, and all it knows of that says so. */
export type GoalMailRead =
  | { readonly reading: Omit<Extract<GoalReading, { state: 'read' }>, 'at'>; readonly counted: readonly GoalCounted[] }
  | { readonly reading: Omit<Extract<GoalReading, { state: 'incomplete' | 'failed' }>, 'at'>; readonly counted?: undefined };

/** An email that came in, for a goal that waits for its kind. */
export interface GoalMailCame {
  readonly email: MailFactEmailRef & { readonly thing_id: string };
  /** The kind's name, and what the email came to say, where the owner waits for one value. */
  readonly text: string;
}

/** What one email says of a thing. `kept`: what was counted of it before it was deleted. */
interface Said extends ThingFoldFact {
  readonly email: MailFactEmailRef;
  readonly thing_id: string;
  readonly keys: readonly string[];
  readonly same?: string;
  readonly kept?: true;
}

const unreadable = (text: string): string => createHash('sha256').update(text).digest('base64url').slice(0, 22);
/** `order_id=1042` without the number: which value it is of, and whether it is the same one. */
const identityKey = (key: string): string => { const at = key.indexOf('='); return `${key.slice(0, at)}=${unreadable(key)}`; };
const sameEmail = (a: MailFactEmailRef, b: MailFactEmailRef): boolean => a.slug === b.slug && a.record_id === b.record_id;
const oldestFirst = (a: Said, b: Said): number =>
  a.email_at - b.email_at || (a.arrival ?? 0) - (b.arrival ?? 0) || a.created_at - b.created_at || (a.fact_id < b.fact_id ? -1 : 1);
const emails = (count: number): string => (count === 1 ? '1 email' : `${String(count)} emails`);
const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`);
const isMoney = (value: MailFactValue | null): value is Extract<MailFactValue, { readonly amount: string }> =>
  value !== null && typeof value === 'object' && 'amount' in value;

export const createGoalMailNumbers = (deps: GoalMailNumberDeps) => {
  const types = (): MailFactTypeSpec[] => deps.facts()?.listCustomTypes() ?? [];

  /** Who wrote an email never changes, and a look reads the same ones again and again. By the owner's addresses at the time. */
  let writers = { own: '', known: new Map<string, { readonly theirs: boolean; readonly message_id?: string }>() };
  /** Whether somebody else wrote it, and what names it in every mailbox. */
  const writerOf = (): ((email: MailFactEmailRef) => { readonly theirs: boolean; readonly message_id?: string }) => {
    const boxes = new Map(deps.mailboxes().map((box) => [box.slug, box])); const own = ownAddresses([...boxes.values()]);
    const addresses = [...own].sort().join(' ');
    if (writers.own !== addresses || writers.known.size > WRITERS_MAX) writers = { own: addresses, known: new Map() };
    const { known } = writers;
    return ({ slug, record_id }) => {
      const id = `${slug}/${record_id}`; const before = known.get(id);
      if (before !== undefined) return before;
      const row = boxes.get(slug)?.get(record_id) ?? null;
      // Deleted a moment ago: what is read from it goes next.
      if (row === null) return { theirs: false };
      const { rfc_message_id } = row.hot_fields;
      const writer = { theirs: isFromOthers(row, own), ...(typeof rfc_message_id === 'string' && rfc_message_id !== '' ? { message_id: rfc_message_id } : {}) };
      known.set(id, writer);
      return writer;
    };
  };

  /** The mailboxes that bring mail and are behind now, by their addresses. */
  const behind = (): string[] => deps.mailboxes().filter((box) => box.receiveCapable && collectionSourceFreshnessOf(() => box.health(), deps.now()).stale)
    .map((box) => box.accountEmail.trim() || box.slug);

  /** Whether these emails, put together, say what the owner chose. */
  const says = ({ where = {} }: GoalMailKind, folded: Pick<FoldedThing, 'variables' | 'complete'>, kept: boolean): boolean => Object.entries(where)
    // What a deleted email left out is not known any more: it counted.
    .every(([name, value]) => (name === 'complete' ? kept || folded.complete === value : folded.variables[name] === value));

  /** Since which of its emails a thing says it, the oldest first: a second yes does not make it a yes again. */
  const saidSince = (spec: MailFactTypeSpec, of: GoalMailKind, all: readonly Said[]): Said | undefined => {
    let from: Said | undefined;
    for (const [index, one] of all.entries()) {
      const next = all[index + 1];
      // What one email says in several places it says at once.
      if (next !== undefined && sameEmail(next.email, one.email)) continue;
      const so_far = all.slice(0, index + 1);
      from = says(of, foldThing(spec, so_far), so_far.some((each) => each.kept === true)) ? from ?? one : undefined;
    }
    return from;
  };

  const read = (number: GoalMailNumber, target_on: string, before: readonly GoalCounted[] = []): GoalMailRead => {
    const not = (state: 'incomplete' | 'failed', why: string): GoalMailRead => ({ reading: { state, why, by: 'mail' } });
    const store = deps.facts(); const own = types(); const spec = goalMailTypeOf(number.type, own);
    if (store === undefined) return not('failed', 'Recued reads no emails here.');
    const problem = goalMailProblem(number, own);
    if (spec === undefined || problem !== undefined) return not('failed', problem ?? 'That kind of email is not here any more.');
    const boxes = new Map(deps.mailboxes().map((box) => [box.slug, box]));
    if (![...boxes.values()].some((box) => box.receiveCapable)) return not('incomplete', 'No mailbox that brings your mail is connected.');
    const late = behind();
    if (late.length > 0) return not('incomplete', `The mail of ${listed(late)} is not up to date here, so something may be missing.`);

    const zone = deps.timeZone(); const { add_up } = number;
    const midnight = (date: string): number => zonedWallClockToEpochMs(date, zone) ?? calendarDayMs(date)!;
    const first = midnight(number.since); const after = midnight(assetDateAt(calendarDayMs(target_on)! + DAY, 'UTC'));
    const inTime = (at: number): boolean => at >= first && at < after;

    // By the thing they are about. One email that came to two of the owner's mailboxes is one email.
    const things = new Map<string, Said[]>(); const thingOf = new Map<string, string>();
    const put = (id: string, said: Said): void => { things.set(id, [...things.get(id) ?? [], said]); };
    const waiting = new Set<string>(); const loose = new Set<string>(); const writer = writerOf();
    const add = (fact: StoredMailFact): void => {
      const { theirs, message_id } = writer(fact.email);
      if (!theirs) return;
      if (fact.thing_id === null) {
        if (inTime(fact.email_at)) (fact.ai?.state === 'waiting' ? waiting : loose).add(`${fact.email.slug}/${fact.email.record_id}`);
        return;
      }
      const same = message_id === undefined ? undefined : unreadable(`${message_id} ${fact.template_id ?? ''} ${String(fact.position)}`);
      const id = thingOf.get(fact.thing_id) ?? (same === undefined ? undefined : thingOf.get(same)) ?? fact.thing_id;
      thingOf.set(fact.thing_id, id);
      if (same !== undefined && !thingOf.has(same)) thingOf.set(same, id);
      put(id, { ...fact, thing_id: fact.thing_id, keys: fact.identity_keys.map(identityKey), ...(same !== undefined ? { same } : {}) });
    };
    for (const fact of store.factRecordsSince(number.type, first)) add(fact);

    // What it counted by an email that is gone goes on as one more email of that thing. While the email is here, what is read
    // from it now holds, also where it was read again.
    const isHere = (email: MailFactEmailRef): boolean => {
      const at = store.emailMovedTo(email) ?? email;
      return (boxes.get(at.slug)?.get(at.record_id) ?? null) !== null;
    };
    for (const kept of before) {
      if (isHere(kept.email) || (kept.same !== undefined && thingOf.has(kept.same))) continue;
      const keys = kept.keys ?? [];
      const id = thingOf.get(kept.thing_id) ?? [...things].find(([, all]) => {
        const theirs = all.flatMap((one) => one.keys);
        return keys.some((key) => theirs.includes(key)) && !identitiesDisagree(keys, theirs);
      })?.[0] ?? kept.thing_id;
      const { complete: _complete, ...said } = number.where ?? {};
      const amount = kept.amount === undefined || add_up === undefined ? {}
        : { [add_up.variable]: add_up.currency === undefined ? kept.amount : { amount: String(kept.amount), currency: add_up.currency } };
      put(id, { fact_id: '', email: kept.email, email_at: kept.at, created_at: 0, passes: {}, variables: { ...said, ...amount }, thing_id: kept.thing_id, keys,
        ...(kept.same !== undefined ? { same: kept.same } : {}), kept: true });
    }

    const [asked] = Object.keys(number.where ?? {}); const counted: GoalCounted[] = [];
    let silent = 0; let no_amount = 0; const other = new Map<string, number>();
    for (const [thing_id, unordered] of things) {
      const all = unordered.sort(oldestFirst); const folded = foldThing(spec, all); const from = saidSince(spec, number, all);
      if (from === undefined) {
        // Nothing says what it is, which is not the same as saying something else.
        if (asked !== undefined && asked !== 'complete' && (folded.variables[asked] ?? null) === null && inTime(all.at(-1)!.email_at)) silent += 1;
        continue;
      }
      const counts = inTime(from.email_at); const value = add_up === undefined ? null : folded.variables[add_up.variable] ?? null;
      const money = isMoney(value); const amount = money ? Number(value.amount) : typeof value === 'number' ? value : Number.NaN;
      if (add_up !== undefined && counts) {
        if (!Number.isFinite(amount)) { no_amount += 1; continue; }
        if (money && value.currency !== add_up.currency) { other.set(value.currency, (other.get(value.currency) ?? 0) + amount); continue; }
      }
      const keys = [...new Set(all.flatMap((one) => one.keys))];
      counted.push({ thing_id, at: from.email_at, email: from.email, ...(add_up !== undefined && counts ? { amount } : {}),
        ...(keys.length > 0 ? { keys } : {}), ...(from.same !== undefined ? { same: from.same } : {}), ...(counts ? {} : { out: true as const }) });
    }

    const in_time = counted.filter((one) => one.out !== true);
    const left = [
      ...(waiting.size > 0 ? [`${emails(waiting.size)} that AI has still to read`] : []),
      ...(silent > 0 ? [`${String(silent)} with no ${goalMailWords(asked!)} that could be read`] : []),
      ...(no_amount > 0 ? [`${String(no_amount)} with no ${goalMailWords(add_up!.variable)} that could be read`] : []),
      ...[...other].map(([currency, amount]) => goalAmountText(amount, currency)),
      ...(loose.size > 0 ? [`${emails(loose.size)} that may be about something counted already`] : []),
    ];
    return {
      // Added up in ten-thousandths, whole ones: 0.1 and 0.2 are 0.3.
      reading: { state: 'read', by: 'mail', value: add_up === undefined ? in_time.length : in_time.reduce((sum, one) => sum + Math.round((one.amount ?? 0) * 10_000), 0) / 10_000,
        ...(add_up?.currency !== undefined ? { unit: add_up.currency } : {}), ...(left.length > 0 ? { not_counted: `Not counted: ${listed(left)}.` } : {}) },
      counted: counted.sort((a, b) => b.at - a.at),
    };
  };

  return {
    /** What a goal can count and wake for; nothing where the server reads no facts. */
    choices: (): GoalMailChoices | undefined => {
      const store = deps.facts();
      return store === undefined ? undefined : { types: store.listCustomTypes(),
        templates: store.listTemplates({ active: true }).map(({ template_id, name, type, active }) => ({ template_id, name, type, active })) };
    },
    problem: (of: GoalMailKind & Pick<GoalMailNumber, 'add_up'>): string | undefined =>
      (deps.facts() === undefined ? 'Recued reads no emails here.' : goalMailProblem(of, types())),
    /** What changes whenever its number can: an email read, read again or deleted, a mailbox behind or back. */
    state: ({ type }: Pick<GoalMailNumber, 'type'>): Readonly<Record<string, number>> => ({ ...deps.facts()?.factsState(type), behind: behind().length }),
    read,
    /** Whether what was read from its emails can still be looked at. */
    isHere: (thing_id: string): boolean => (deps.facts()?.getThing(thing_id) ?? null) !== null,
    /** An email that just came to say what one of these kinds waits for, when somebody else wrote it. As for an automation, a
     *  mailbox's old mail is no news, and one that arrives late is: its own date says nothing of that. */
    came: (event: WarehouseEvent, kinds: readonly GoalMailKind[]): GoalMailCame | undefined => {
      const fact = event.record?.fact as { readonly email: MailFactEmailRef } | undefined; const own = types();
      if (fact === undefined || event.in_drain === true || event.origin === 'backfill') return undefined;
      const kind = kinds.find((one) => {
        const rule = one.type === event.slug ? goalMailRule(one, own) : undefined;
        return rule !== undefined && matchesTriggerDispatchFilter(rule, { ...event });
      });
      const spec = kind === undefined ? undefined : goalMailTypeOf(kind.type, own);
      if (kind === undefined || spec === undefined || !writerOf()(fact.email).theirs) return undefined;
      const said = goalMailSays(spec, kind);
      return { email: { ...fact.email, thing_id: event.record_id }, text: `An email came in: “${spec.name}”${said === undefined ? '' : `, ${said}`}.` };
    },
  };
};
export type GoalMailNumbers = ReturnType<typeof createGoalMailNumbers>;
