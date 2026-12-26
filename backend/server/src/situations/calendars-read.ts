/** 2026-12-25 (D-325; the owner: "yea go ahead with the situation.query") — the calendars behind a read, as a model is told
 *  of them: `situation.query`'s `calendars`, and the note it and `calendar.search` give when none of them is the owner's. */
import { collectionSourceFreshnessFanOut, type CollectionHealth, type SituationCalendar } from '@recued/contracts';
import { DEFAULT_LOCAL_CALENDAR_SLUG } from '../collections/calendar/local-provider.js';
import { calendarAddressOf, calendarProviderKindOf } from '../collections/calendar/provider.js';
import { eventWhenOnTurnClock } from '../chat-clock.js';

/** D-405 slice 6 — the note when the only calendar read is the one every server makes
 *  for itself (`local`): what that calendar holds, and that an empty answer is not the owner's free day.
 *  Words as slice 2's line for a calendar the owner names (`featureStepSentence('calendar')`). */
export const SERVER_CALENDAR_ONLY_NOTE = 'The only calendar read is Recued\'s own on this server, which holds only the events '
  + 'added in Recued: no calendar of the owner\'s is connected. What it holds says nothing about their other calendars; '
  + 'say those cannot be read until one is connected, and never that the owner is free.';

/** Whether a calendar is the one every server makes for itself, which the owner connected nothing to have. */
export const isServersOwnCalendar = (calendar: { slug: string }): boolean =>
  calendar.slug === DEFAULT_LOCAL_CALENDAR_SLUG && calendarProviderKindOf(calendar) === 'local';

/** A calendar as a read found it, before the reader's clock writes when it last synced. */
export interface CalendarRead { slug: string; name: string; up_to_date: boolean; last_success_at: number | null; servers_own: boolean }

/** Every calendar in `collections`, by the verdict `calendar.search` gives (`collectionSourceFreshnessFanOut`).
 *  ⛔ Named as the owner names it, by its provider and address: the slug is whatever it was connected under
 *  (`calendarAddressOf`), and stands in only for an address its provider does not give. */
export const calendarsRead = (collections: ReadonlyArray<{ slug: string; health: () => CollectionHealth }>, now: number): CalendarRead[] => {
  const verdicts = collectionSourceFreshnessFanOut(collections, now);
  return collections.map((calendar, index) => {
    const { address, provider } = calendarAddressOf(calendar); const servers_own = isServersOwnCalendar(calendar);
    const which = address || calendar.slug;
    return { slug: calendar.slug, name: provider === '' ? which : servers_own ? provider : `${provider} (${which})`,
      up_to_date: !verdicts[index]!.stale, last_success_at: verdicts[index]!.last_success_at, servers_own };
  });
};

/** What a read of a time says of them: one that is behind with when it last synced, on the reader's clock. */
export const situationCalendars = (calendars: readonly CalendarRead[], zone: string): SituationCalendar[] =>
  calendars.map(({ name, up_to_date, last_success_at: at }) => ({ name, up_to_date,
    ...(up_to_date ? {} : { last_synced: at === null ? null : eventWhenOnTurnClock({ start_at: at, end_at: at }, zone) ?? null }) }));
