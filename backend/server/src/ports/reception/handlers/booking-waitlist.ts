import type { IncomingMessage, ServerResponse } from 'node:http';
import { RECEPTION_BOOKING_OFFER_PATH, type ReceptionBookingWaitlist } from '../../../reception-booking-waitlist.js';
import type { PublicEndpointRegistryStore } from '../../../storage/public-endpoint-registry-store.js';
import { extractReceptionBearer, readLiveReceptionEndpoint } from '../endpoint-authority.js';
import { htmlEscape } from './reception-page-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';
import {
  readSchedulingBookingBody, writeSchedulingBookingHtml, type createSchedulingLinkBookHandler,
} from './scheduling-link-book.js';
import { renderBookingOfferHtml, renderHead } from './scheduling-link-render.js';
import type { SchedulingFormNonceStore } from './scheduling-link.js';

export const RECEPTION_BOOKING_OFFER_ACCESS_ID = '__booking_offer__';

const writePage = (res: ServerResponse, status: number, title: string, message: string, back?: string): void =>
  writeSchedulingBookingHtml(res, `${renderHead(title)}
<body><main class="rcp-shell"><div class="rcp-card">
<h1 class="rcp-name">${htmlEscape(title)}</h1>
<p class="rcp-tagline">${htmlEscape(message)}</p>
${back ? `<a class="rcp-button" href="${htmlEscape(back)}">Back to booking</a>` : ''}
</div></main></body></html>`, status);

export const createBookingWaitlistHandlers = (deps: {
  waitlist: ReceptionBookingWaitlist;
  getStore: () => PublicEndpointRegistryStore;
  getPepper: () => Buffer;
  getFormNonceStore: () => SchedulingFormNonceStore;
  book: ReturnType<typeof createSchedulingLinkBookHandler>;
  trustProxy: boolean;
  now: () => number;
}) => ({
  async join(req: IncomingMessage, res: ServerResponse, endpointId: string): Promise<void> {
    if (!verifyReceptionSameOrigin(req, deps.trustProxy)) {
      writePage(res, 403, 'Couldn’t join the waitlist', 'Submission blocked by origin policy.');
      return;
    }
    const mediaType = req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
    if (mediaType !== 'application/x-www-form-urlencoded') {
      writePage(res, 415, 'Couldn’t join the waitlist', 'Open the booking page and submit the waitlist form.');
      return;
    }
    let form: URLSearchParams;
    try {
      form = new URLSearchParams(await readSchedulingBookingBody(req));
    } catch {
      writePage(res, 413, 'Couldn’t join the waitlist', 'The form could not be read.');
      return;
    }
    const authorize = () => readLiveReceptionEndpoint(req, endpointId, 'scheduling_link', deps) !== null;
    const duration = Number(form.get('duration'));
    const back = `/reception/scheduling/${encodeURIComponent(endpointId)}?t=${encodeURIComponent(extractReceptionBearer(req))}&duration=${duration}`;
    if (!authorize() || !deps.waitlist.enabled(endpointId)) {
      writePage(res, 410, 'Waitlist unavailable', 'Ask the organizer for current booking options.');
      return;
    }
    if (!deps.getFormNonceStore().consume(`waitlist:${endpointId}`, form.get('form_nonce') ?? '', deps.now())) {
      writePage(res, 400, 'Couldn’t join the waitlist', 'Reopen the booking page to get a fresh form.', back);
      return;
    }
    const result = deps.waitlist.join(endpointId, {
      email: form.get('email') ?? '', first_date: form.get('first_date') ?? '',
      last_date: form.get('last_date') ?? '', duration_minutes: duration,
    }, authorize);
    switch (result) {
      case 'joined':
        writePage(res, 200, 'You’re on the waitlist', 'The organizer can send you a private link if an eligible time opens.', back);
        return;
      case 'available':
        writePage(res, 409, 'A time has opened', 'Check the booking page for available times.', back);
        return;
      case 'invalid':
        writePage(res, 400, 'Couldn’t join the waitlist', 'Enter a valid email address and date range.', back);
        return;
      case 'unavailable':
        writePage(res, 503, 'Booking availability could not be checked', 'Please try again shortly.', back);
        return;
      case 'full':
        writePage(res, 409, 'The waitlist is full', 'Check the booking page again later.', back);
        return;
      case 'closed':
        writePage(res, 410, 'Waitlist unavailable', 'Ask the organizer for current booking options.');
    }
  },
  async claim(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('x-robots-tag', 'noindex, nofollow');
    res.setHeader('content-security-policy', "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const path = (req.url ?? '').split('?', 1)[0]!;
    const token = path.slice(RECEPTION_BOOKING_OFFER_PATH.length + 1);
    const offer = deps.waitlist.resolve(token);
    if (!offer) {
      writePage(res, 410, 'Offer unavailable', 'This appointment offer has expired or is no longer available.');
      return { action_taken: 'reject', outcome: 'rejected' } as const;
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('allow', 'GET, POST');
      writePage(res, 405, 'Method not allowed', 'Open the appointment offer in your browser.');
      return { action_taken: 'reject', outcome: 'rejected' } as const;
    }
    if (req.method === 'POST') {
      await deps.book(req, res, { endpoint_id: offer.endpoint.endpoint_id, kind: 'scheduling_link_packet' }, { token, path });
      return res.statusCode === 200 ? { action_taken: 'submit', outcome: 'ok' } as const
        : { action_taken: 'reject', outcome: 'rejected' } as const;
    }
    if (offer.submitted) {
      writePage(res, 200, 'Booking received', 'This appointment request has already been received.');
      return { action_taken: 'view', outcome: 'ok' } as const;
    }
    if (!deps.waitlist.isClaimable(offer)) {
      writePage(res, 409, 'Offered time unavailable', 'Ask the organizer for another appointment time.');
      return { action_taken: 'reject', outcome: 'rejected' } as const;
    }
    const tz = offer.config.available_window_definition.tz;
    let expiresLabel = new Date(offer.expires_at).toISOString();
    try {
      expiresLabel = new Intl.DateTimeFormat('en', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(offer.expires_at);
    } catch {
      // A legacy link can carry a time zone that Intl does not recognize.
    }
    writeSchedulingBookingHtml(res, renderBookingOfferHtml({
      display_name: offer.config.display_name, tz_label: tz, slot_label: deps.waitlist.claimSlotLabel(offer), claim_path: path,
      expires_label: expiresLabel, form_nonce: deps.getFormNonceStore().issue(`booking-offer:${offer.id}`, deps.now()),
      required_visitor_fields: offer.config.required_visitor_fields,
    }), 200);
    return { action_taken: 'view', outcome: 'ok' } as const;
  },
});
