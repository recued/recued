import { RpcError } from '@recued/contracts';
import { handleCollectionMailSend } from '../../collections/collection-handler.js';
import type { CollectionRegistry } from '../../collections/registry.js';
import { withRunAbortContext } from '../../execution/run-abort-context.js';
import type { BookingHostNotice } from '../../storage/reception-booking-host-store.js';

const noticeLabels: Record<BookingHostNotice['kind'], { subject: string; message: (title: string) => string }> = {
  confirmed: { subject: 'Booking confirmed', message: title => `${title} was confirmed.` },
  moved: { subject: 'Booking rescheduled', message: title => `${title} was rescheduled.` },
  cancelled: { subject: 'Booking cancelled', message: title => `${title} was cancelled.` },
  cover_assigned: { subject: 'Booking coverage assigned', message: title => `You are now covering ${title}.` },
  cover_released: { subject: 'Booking coverage transferred', message: title => `You are no longer assigned to ${title} at the time below.` },
};

export const sendBookingHostNotice = async (
  registry: CollectionRegistry,
  notice: BookingHostNotice,
  senderReady: () => boolean,
): Promise<void> => {
  const dates = new Intl.DateTimeFormat('en-US', {
    timeZone: notice.time_zone, dateStyle: 'full', timeStyle: 'short',
  });
  const label = noticeLabels[notice.kind];
  await withRunAbortContext({ unattended_mail: true }, () => handleCollectionMailSend({ registry }, {
    instance: notice.sender,
    to: [notice.email],
    subject: label.subject,
    body_text: label.message(notice.title) + '\n\n'
      + dates.formatRange(notice.start_at, notice.end_at) + ` (${notice.time_zone})\n`
      + `Booking reference · ${notice.booking_id}`,
    reconciliation_id: `${notice.kind === 'cover_released' || notice.kind === 'cover_assigned' ? 'booking-cover' : 'booking-host'}:${notice.seq}`,
  }, {
    // The address belongs to the team's saved roster. That can include the sending mailbox.
    self_addressed: true,
    redact_audit_recipients: true,
    recheck_before_provider_dispatch: true,
    before_dispatch: () => {
      if (!senderReady()) throw new RpcError('resource_changed', 'The booking notice or its mailbox changed.', 409);
    },
  }));
};
