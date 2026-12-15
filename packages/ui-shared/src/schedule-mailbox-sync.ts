import type { ScheduleMailboxSyncRequirement } from '@recued/contracts';
import type { MailboxChoice } from './mailbox-variable.js';
import { e } from './template.js';

export const SCHEDULE_MAILBOX_ATTR = 'data-schedule-sync-mailbox';
export const SCHEDULE_MAILBOX_AGE_ATTR = 'data-schedule-sync-age';

export const scheduleMailboxes = (mailboxes: readonly MailboxChoice[]): readonly MailboxChoice[] =>
  mailboxes.filter(mailbox => mailbox.receive_incarnation);

export const renderScheduleMailboxSyncFields = (
  mailboxes: readonly MailboxChoice[], incarnation: string, minutes: string,
  inputClass: string, currentSlug?: string, disabled = false,
): string => {
  const off = disabled ? ' disabled' : '';
  const missing = incarnation && !mailboxes.some(mailbox => mailbox.receive_incarnation === incarnation);
  return `
    <label>Require recent mailbox sync
      <select class="${e(inputClass)}" ${SCHEDULE_MAILBOX_ATTR}${off}>
        <option value="">No requirement</option>
        ${missing ? `<option value="${e(incarnation)}" selected disabled>${e(currentSlug ?? 'Previously selected mailbox')} (unavailable)</option>` : ''}
        ${mailboxes.map(mailbox => `<option value="${e(mailbox.receive_incarnation!)}"${mailbox.receive_incarnation === incarnation ? ' selected' : ''}>${e(
          mailbox.detail && mailbox.detail !== mailbox.name ? mailbox.name + ' (' + mailbox.detail + ')' : mailbox.name,
        )}</option>`).join('')}
      </select>
    </label>
    <label data-schedule-sync-age-field${incarnation ? '' : ' hidden'}>Maximum sync age (minutes)
      <input class="${e(inputClass)}" type="number" min="1" step="1" value="${e(minutes)}" ${SCHEDULE_MAILBOX_AGE_ATTR}${off}>
    </label>`;
};

export const readScheduleMailboxSyncFields = (
  mailboxes: readonly MailboxChoice[], incarnation: string, minutes: string,
): ScheduleMailboxSyncRequirement | null => {
  if (!incarnation) return null;
  const mailbox = mailboxes.find(choice => choice.receive_incarnation === incarnation);
  if (!mailbox) throw new Error('Choose an available mailbox.');
  const max_age_minutes = Number(minutes);
  if (!Number.isSafeInteger(max_age_minutes) || max_age_minutes <= 0
    || !Number.isSafeInteger(max_age_minutes * 60_000)) throw new Error('Enter a positive whole number of minutes.');
  return { slug: mailbox.name, incarnation, max_age_minutes };
};
