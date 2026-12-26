import type { AvailabilityPoll, AvailabilityPollTime } from '@recued/contracts';
import { e } from '@recued/ui-shared';

export const formatTime = ({ start_at, end_at }: AvailabilityPollTime, timeZone: string) => {
  const date = new Intl.DateTimeFormat(undefined, { timeZone, weekday: 'short', month: 'short', day: 'numeric' });
  const time = new Intl.DateTimeFormat(undefined, { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const startDay = date.format(start_at), endDay = date.format(end_at);
  const zone = (at: number) => time.formatToParts(at).find(part => part.type === 'timeZoneName')?.value;
  if (startDay === endDay && zone(start_at) === zone(end_at)) {
    return `${startDay}, ${time.formatRange(start_at, end_at)}`;
  }
  return `${startDay}, ${time.format(start_at)} to ${startDay === endDay ? '' : `${endDay}, `}${time.format(end_at)}`;
};

export type PollGuest = AvailabilityPoll['guests'][number];

export const acceptsTimeChoice = (row: AvailabilityPoll): boolean => row.status === 'open' || row.status === 'expired';

export const timeLabel = (row: AvailabilityPoll, index: number): string =>
  `Time ${index + 1} · ${formatTime(row.times[index]!, row.timezone)}`;

export const guestReply = (guest: PollGuest, index: number | null) => {
  const times = guest.available_times;
  if (times === null) return { state: 'waiting', label: 'Awaiting reply' };
  if (index === null) return {
    state: 'replied',
    label: times.length > 0 ? `Available for ${times.length} ${times.length === 1 ? 'time' : 'times'}` : 'None of the times work',
  };
  return times.includes(index) ? { state: 'available', label: 'Available' } : { state: 'unavailable', label: 'Unavailable' };
};

export const responseCounts = (row: AvailabilityPoll, index: number): string => {
  const waiting = row.guests.filter(guest => guest.available_times === null).length;
  const available = row.guests.filter(guest => guest.available_times?.includes(index)).length;
  return `${available} available · ${row.guests.length - available - waiting} unavailable · ${waiting} awaiting reply`;
};

export const responseSummary = (row: AvailabilityPoll, index: number | null) =>
  index === null ? '' : `Time ${index + 1} · ${responseCounts(row, index)}`;

export const offeredTimes = (row: AvailabilityPoll, index: number | null, now: number, busy: boolean) => {
  const best = Math.max(...row.times.filter(time => time.start_at > now).map(time => time.available_count));
  return `<fieldset aria-label="Offered times" class="poll-list poll-options"${busy ? ' disabled' : ''}>
    ${row.times.map((time, slot) => {
      const past = time.start_at <= now;
      const selectable = acceptsTimeChoice(row) && !past;
      const everyone = time.available_count === row.guests.length;
      const lead = selectable && best > 0 && time.available_count === best;
      const count = `${time.available_count} of ${row.guests.length} available`;
      const info = past ? 'Passed' : everyone ? 'Everyone can make it' : lead ? 'Most available' : '';
      const text = `<span class="poll-number">${slot + 1}</span>
        <span class="poll-time-copy">${e(formatTime(time, row.timezone))}</span>
        <span class="poll-tally"${lead ? ' data-leading' : ''}>${time.available_count}/${row.guests.length}
          ${info ? `<small>${past ? 'Passed' : everyone ? 'All' : 'Top'}</small>` : ''}</span>`;
      return selectable ? `<label class="poll-time">
        <input type="radio" name="time" value="${slot}" data-poll-field="choose-${slot}" data-poll-focus="choose-${slot}"
          aria-label="${e(timeLabel(row, slot))} · ${count}${info ? ' · ' + info : ''}"${slot === index ? ' checked' : ''}>${text}</label>`
        : `<div class="poll-time${slot === index ? ' poll-chosen' : ''}">${text}</div>`;
    }).join('')}
  </fieldset>`;
};

export const guestColumns = (row: AvailabilityPoll, times: string[], index: number | null, now: number, busy: boolean) => `
  <div class="poll-slots">
    ${row.times.map((time, slot) => {
      const label = e(times[slot]!);
      return acceptsTimeChoice(row) && time.start_at > now
        ? `<button type="button" data-poll-action="compare" data-poll-value="${slot}" data-poll-focus="compare:${slot}"
          title="${label}" aria-label="Show replies for ${label}" aria-pressed="${slot === index}"${busy ? ' disabled' : ''}>${slot + 1}</button>`
        : `<span title="${label}">${slot + 1}</span>`;
    }).join('')}
  </div>`;

export const guestCells = (guest: PollGuest, times: string[], index: number | null) => `
  <div class="poll-slots">
    ${times.map((time, slot) => {
      const { label, state } = guestReply(guest, slot);
      const title = e(`${time} · ${label}`);
      return `<span role="img" aria-label="${title}" title="${title}" data-slot="${slot}" data-answer="${state}"${slot === index ? ' data-selected' : ''}>
        ${state === 'available' ? '✓' : state === 'waiting' ? '?' : '×'}</span>`;
    }).join('')}
  </div>`;
