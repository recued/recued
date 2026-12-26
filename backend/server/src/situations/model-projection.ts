import { contactExcludedFromProactive, type SituationItem, type SituationRef, type SituationResult } from '@recued/contracts';
import type { ContactStore } from '../storage/contact-store.js';
import { eventWhenOnTurnClock, withWeekdays } from '../chat-clock.js';
import { assetContextModelProjection } from './asset-context-model-projection.js';
import { OCCASION_NEXT_KIND } from './sources.js';

/** A check's ref field names the record it is checked against
 * (`trip_validity:booking:<id>`, `trip_document:<traveller>`), and an id inside
 * a string is beyond every privacy tag: a traveller's contact id can be their
 * email. A model reads the kind of check alone; the trip is in the item's
 * evidence and the traveller in its `who`, both aliased. */
const refForModel = <T extends { field?: string }>(value: T): T => value.field === undefined ? value
  : { ...value, field: value.field.replace(/^(trip_validity|trip_document):.*$/su, '$1') };

/** A contact's name by an id an item's `who` carries, as the store names it; none
 * for a person no longer on file or one the owner marked (hidden, deceased, former
 * partner). */
export const situationPersonName = (contacts: Pick<ContactStore, 'get' | 'getByContactIdResolved'> | undefined) =>
  (id: string): string | undefined => {
    const contact = contacts?.getByContactIdResolved(id) ?? contacts?.get(id);
    return contact?.name && !contactExcludedFromProactive(contact) ? contact.name : undefined;
  };

/** What a model's copy of an item is written against: the turn's clock, and the Agenda's
 * rule for a private item. Neither is part of the item. */
export interface SituationModelView { zone?: string; isPrivate?: (item: SituationItem) => boolean }

const DAY_MS = 86_400_000;
const dayAfter = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** When an item happens, written for a model on the turn's clock, as `calendar.search`
 * writes an event: `Tuesday 2026-10-20 09:00–10:00 (UTC-07:00)`. A declared whole day keeps its
 * own label in every zone (`when_day`): `Tuesday 2026-10-20, all day`, and its last day too when
 * it spans several whole days. None without a zone (an MCP caller keeps its own clock)
 * or without a time. `when.value` stays epoch ms, which the overlap arithmetic reads.
 *
 * ⛔ Live (2026-11-04, qwen3.7-plus), given only the epoch ms, an Agenda suggestions run
 * put every one of the owner's meetings an hour early. */
export const situationWhenText = (item: Pick<SituationItem, 'when' | 'when_day'>, zone: string | undefined): string | undefined => {
  if (zone === undefined) return undefined;
  const window = item.when.value;
  if (item.when_day !== undefined) {
    const length = window ? window.to - window.from : 0;
    // Whole days, give or take a clock change (an hour; half of one in a few zones).
    // A span that is not (a trip's check, labelled with its entry day) keeps its one day.
    const days = Math.round(length / DAY_MS);
    const whole = days > 1 && Math.abs(length - days * DAY_MS) <= 90 * 60_000;
    const last = whole ? dayAfter(item.when_day, days - 1) : item.when_day;
    return withWeekdays(last === item.when_day ? `${item.when_day}, all day` : `${item.when_day} – ${last}, all day`);
  }
  return window ? eventWhenOnTurnClock({ start_at: window.from, end_at: window.to }, zone) : undefined;
};

/** "When is the next one?" (D-407 slice 2) is a question about a date not given yet, asked on each day read until it is
 * answered. A model reads it with no date and these words.
 *
 * ⛔ Live (2026-12-24, deepseek-flash), read as `2030-03-02, all day`, 23 of 42 replies to nine captured calls put the
 * owner's counselling session on that day and planned a long run round it; with these words, 0 of 42. */
export const NEXT_NOT_SET_TEXT = 'no date yet: the next one is not set, so nothing is on this day';
const questionForModel = (item: SituationItem): SituationItem => {
  const { when_day: _dayAsked, ...undated } = item;
  return { ...undated, when: { ...item.when, value: null, verdict: 'unknown' }, when_text: NEXT_NOT_SET_TEXT };
};

/** How many of an item's people `who.contacts` names, as a `work.search` row names a note's related contacts:
 * a meeting's note or event can name every attendee, and `who.value` names them all. */
export const SITUATION_ITEM_CONTACTS_MAX = 5;

/** An item as a model reads it, from the tool or from the chat's lookup.
 *
 * ⛔ `who` holds contact ids, and its privacy tag is `name` (`canonical-pii-schemas.ts`):
 * an id aliased as a name mints a person alias of its own, so a model asked about Ana Lin
 * as `pii.Person2` met her records as `pii.Person1`. Live, with `who: match`, it said they
 * were someone else's. The model reads each person's name instead, aliased as the same
 * name is everywhere; a person without one (`situationPersonName`) keeps the id.
 * Each person with a name is in `who.contacts` too, by the id `contact.read` takes and that
 * name (`SITUATION_ITEM_CONTACTS_MAX` of them), each id tagged as an id, never as a name.
 * ⛔ Live (2026-11-27), given the name alone and asked "What is their email address?" about a
 * picked note, the model searched contacts by the name and, beside a second contact of that
 * name, asked which one; each right answer read the note with `work.read` first, for the id.
 * Given the turn's zone it says when the item happens (`situationWhenText`), and given the
 * Agenda's rule it marks an item the owner's notifications call only "a reminder in Yours". */
export const situationItemForModel = (item: SituationItem, personName?: (id: string) => string | undefined, view: SituationModelView = {}): SituationItem => {
  const when_text = situationWhenText(item, view.zone);
  // `private` goes beside the title and `when_text` beside `when`, where a model reading the row
  // meets each. ⛔ Live (2026-11-04), told to call "a private reminder" only that and given no
  // sign of which item it was, the model named the owner's private occasion 7 times in 7.
  const { ref, kind, what, when, ...rest } = item;
  const people = item.who.value && personName ? item.who.value.map(id => ({ id, name: personName(id) })) : undefined;
  // Each named person once, in the order `who` names them.
  const named = new Map<string, string>();
  for (const { id, name } of people ?? []) if (name !== undefined && !named.has(id)) named.set(id, name);
  const contacts = [...named].slice(0, SITUATION_ITEM_CONTACTS_MAX).map(([contact_id, name]) => ({ contact_id, name }));
  const copy: SituationItem = { ref: refForModel(ref), kind, ...(view.isPrivate?.(item) ? { private: true as const } : {}),
    what: { ...what, evidence: what.evidence.map(refForModel) },
    when: { ...when, evidence: when.evidence.map(refForModel) },
    ...(when_text !== undefined ? { when_text } : {}),
    ...rest, evidence: item.evidence.map(refForModel),
    where: { ...item.where, evidence: item.where.evidence.map(refForModel) },
    who: { ...item.who, ...(people ? { value: people.map(({ id, name }) => name ?? id) } : {}),
      ...(contacts.length ? { contacts } : {}),
      evidence: item.who.evidence.map(refForModel) },
  };
  return kind === OCCASION_NEXT_KIND ? questionForModel(copy) : copy;
};

/** D-407 slice 3 (I4) — a situation result as a recipe or an MCP app reads it (the kernel
 * `situation-query`): an item the Agenda keeps private says so beside its title, and "When is the
 * next one?" says no date is set, as the chat's copy does (`situationItemForModel`), so every AI is
 * told the same thing. Nothing else in the result changes: a recipe still has the question's day.
 * Before, an app over MCP read a private occasion with no sign it was one. */
export const markPrivateSituationItems = (result: SituationResult, isPrivate: (item: SituationItem) => boolean): SituationResult => ({
  ...result,
  clusters: result.clusters.map(cluster => ({ ...cluster, items: cluster.items.map(raw => {
    const item = raw.kind === OCCASION_NEXT_KIND ? { ...raw, when_text: NEXT_NOT_SET_TEXT } : raw;
    if (!isPrivate(item)) return item;
    const { ref, kind, ...rest } = item;
    return { ref, kind, private: true as const, ...rest };
  }) })),
});

/** Mark each structured value at its source, for a tool result: the egress
 * resolver reads the markers before any text is rendered. The chat's lookup
 * sends its items unmarked (`prefetch.ts`). */
export const situationModelProjection = (result: SituationResult, personName?: (id: string) => string | undefined, view: SituationModelView = {}): SituationResult => {
  const ref = (value: SituationRef): SituationRef => ({ ...refForModel(value), __entity: 'situation_ref' } as SituationRef);
  return { ...result, ...(result.fact_context ? { fact_context: assetContextModelProjection(result.fact_context) } : {}), clusters: result.clusters.map(cluster => ({ ...cluster,
    subjects: cluster.subjects.map(ref), items: cluster.items.map(item => situationItemForModel(item, personName, view)).map(item => ({ ...item,
      __entity: 'situation_item', ref: ref(item.ref), evidence: item.evidence.map(ref),
      what: { ...item.what, evidence: item.what.evidence.map(ref) },
      when: { ...item.when, evidence: item.when.evidence.map(ref) },
      where: { ...item.where, evidence: item.where.evidence.map(ref) },
      who: { ...item.who, evidence: item.who.evidence.map(ref) },
    })),
  })), ambiguous: result.ambiguous.map(value => ({ ...value, __entity: 'situation_ambiguity', choices: value.choices.map(ref) })) };
};
