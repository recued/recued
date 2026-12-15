import type { IncomingMessage, ServerResponse } from 'node:http';
import { RpcError, type ReceptionAccessAction, type ReceptionAccessOutcome, type SessionSignupDetails } from '@recued/contracts';
import {
  RECEPTION_SESSION_SIGNUP_PATH, SESSION_SIGNUP_ID, SESSION_SIGNUP_LINK_KEY, SESSION_SIGNUP_SECRET, type ReceptionSessionSignups,
} from '../../../reception-session-signup.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { htmlEscape as e } from './reception-page-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';

export const RECEPTION_SESSION_SIGNUP_ACCESS_ID = '__session_signup__';
const MAX_FORM_BYTES = 4096;
const readForm = (req: IncomingMessage): Promise<URLSearchParams | null> => new Promise(resolve => {
  let bytes = 0;
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= MAX_FORM_BYTES) chunks.push(chunk);
    else resolve(null);
  });
  req.on('end', () => resolve(bytes <= MAX_FORM_BYTES ? new URLSearchParams(Buffer.concat(chunks).toString('utf8')) : null));
  req.on('error', () => resolve(null));
  req.on('aborted', () => resolve(null));
});

const schedule = (event: SessionSignupDetails) => {
  const format = new Intl.DateTimeFormat('en', {
    timeZone: event.timezone, dateStyle: 'full', timeStyle: 'short',
  });
  return `<p class="rcp-tagline">${e(format.formatRange(event.start_at, event.end_at))} · ${e(event.timezone)}</p>`;
};

const writePage = (res: ServerResponse, status: number, title: string, content: string): void => {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'cache-control': 'no-store, max-age=0',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
  });
  res.end(`<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(title)}</title><link rel="stylesheet" href="${RECEPTION_PAGE_STYLE_SRC}">
    </head><body><main class="rcp-shell"><div class="rcp-card"><h1 class="rcp-name">${e(title)}</h1>
    ${content}</div></main></body></html>`);
};

export const createSessionSignupHandler = (service: ReceptionSessionSignups, trustProxy: boolean) =>
  async (req: IncomingMessage, res: ServerResponse): Promise<{ action_taken: ReceptionAccessAction; outcome: ReceptionAccessOutcome }> => {
    const [pathname, query] = (req.url ?? '').split('?', 2);
    const id = pathname?.slice(RECEPTION_SESSION_SIGNUP_PATH.length + 1) ?? '';
    const params = new URLSearchParams(query);
    const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
    const viewed = { action_taken: 'view', outcome: 'ok' } as const;
    const unavailable = () => {
      writePage(res, 404, 'This link is unavailable', '<p class="rcp-tagline">Ask the organizer for a current link.</p>');
      return rejected;
    };
    if (!SESSION_SIGNUP_ID.test(id) || params.size !== 1) return unavailable();
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('allow', 'GET, POST');
      writePage(res, 405, 'Open the sign-up page', '<p class="rcp-tagline">Use the link provided by the organizer.</p>');
      return rejected;
    }
    const datesKey = params.get('dates');
    const shareKey = params.get('t') ?? '';
    const cancelKey = params.get('cancel');
    const ownReceipt = cancelKey ?? params.get('receipt') ?? '';
    const waitingKey = params.get('waiting') ?? '';
    const offeredKey = params.get('offer');
    const path = `${RECEPTION_SESSION_SIGNUP_PATH}/${id}`;
    const link = `${path}?t=${shareKey}`;
    const receiptLink = `${path}?receipt=${ownReceipt}`;
    if (cancelKey !== null && !SESSION_SIGNUP_SECRET.test(cancelKey)) return unavailable();
    const redirect = (field: 'waiting' | 'receipt', secret: string): void => {
      res.writeHead(303, { location: `${path}?${field}=${secret}`,
        'cache-control': 'no-store, max-age=0', 'referrer-policy': 'no-referrer' });
      res.end();
    };
    const reviewReservation = () => {
      writePage(res, 409, 'Review your reservation',
        `<p role="alert">Open your reservation again to check its current date and status.</p>
        <p><a class="rcp-link" href="${e(receiptLink)}">Open reservation</a></p>`);
      return rejected;
    };
    const unavailableOffer = (reason: 'expired_offer' | 'event_changed' | 'unavailable') => {
      if (reason === 'unavailable') return unavailable();
      const expired = reason === 'expired_offer';
      writePage(res, expired ? 410 : 409, expired ? 'This seat offer expired' : 'The session changed',
        '<p>Contact the organizer for a current offer.</p>');
      return rejected;
    };
    try {
      if (datesKey !== null) {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET');
          writePage(res, 405, 'Open the sign-up page', '<p>Choose a date before signing up.</p>');
          return rejected;
        }
        const page = await service.publicSignupPage(id, datesKey);
        if (!page) return unavailable();
        writePage(res, 200, page.title, page.sessions.length
          ? `<ul class="rcp-sessions">${page.sessions.map(date => {
            const availability = date.remaining > 0
              ? `${date.remaining} ${date.remaining === 1 ? 'seat left' : 'seats left'}`
              : date.waitlist_full ? 'Waitlist full' : 'Waitlist available';
            const action = date.remaining > 0 ? 'Reserve a seat' : 'Join waitlist';
            return `<li><h2>${e(date.title)}</h2>${schedule(date)}<p>${e(availability)}</p>
              ${date.waitlist_full ? '' : `<a class="rcp-link" href="${e(date.path)}">${action}</a>`}</li>`;
          }).join('')}</ul>`
          : '<p>No upcoming dates are open for sign-ups.</p>');
        return viewed;
      }
      if (req.method === 'GET' && SESSION_SIGNUP_SECRET.test(ownReceipt)) {
        const receipt = await service.receipt(id, ownReceipt);
        if (!receipt) return unavailable();
        if (cancelKey !== null) {
          if (receipt.released) { redirect('receipt', ownReceipt); return viewed; }
          if (!receipt.cancel_proof) return reviewReservation();
          writePage(res, 200, 'Cancel your reservation?', `
            <p><strong>${e(receipt.title)}</strong></p>
            ${schedule(receipt)}
            <p>This releases your seat.</p>
            <form method="post" action="${e(`${path}?cancel=${cancelKey}`)}">
              <input type="hidden" name="proof" value="${e(receipt.cancel_proof)}">
              <button class="rcp-cta" type="submit">Confirm cancellation</button>
            </form>
            <p><a class="rcp-link" href="${e(receiptLink)}">Keep my reservation</a></p>`);
          return viewed;
        }
        writePage(res, 200, receipt.title, `
          <p role="status">${receipt.released ? 'Your seat has been released.'
            : receipt.moved ? 'Your reservation was moved. Your seat is reserved.' : 'Your seat is reserved.'}</p>
          ${receipt.event_changed ? '<p>Check the current session time with the organizer.</p>' : ''}
          ${schedule(receipt)}
          <p>Reservation reference <strong>${e(receipt.reservation_id)}</strong></p>
          ${receipt.cancel_proof ? `<p><a class="rcp-link" href="${e(`${path}?cancel=${ownReceipt}`)}">Cancel my reservation</a></p>` : ''}
          <p>Keep this private link to check your reservation.</p>`);
        return viewed;
      }
      if (req.method === 'GET' && SESSION_SIGNUP_SECRET.test(waitingKey)) {
        const waiting = await service.waiting(id, waitingKey);
        if (!waiting) return unavailable();
        const copy = {
          waiting: 'You’re on the waitlist.',
          offered: 'You have a seat offer. Use the private link from the organizer.',
          expired: 'Your seat offer expired.',
          closed: 'Registration has ended.',
          claimed: 'You claimed this seat offer.',
        }[waiting.state];
        writePage(res, 200, waiting.event.title, `${schedule(waiting.event)}<p role="status">${copy}</p>
          <p>Keep this private link to check your waitlist status.</p>`);
        return viewed;
      }
      if (cancelKey === null && offeredKey === null && !SESSION_SIGNUP_LINK_KEY.test(shareKey)) return unavailable();
      if (req.method === 'GET') {
        if (offeredKey !== null) {
          const offer = await service.offer(id, offeredKey);
          if (!offer) return unavailable();
          if (offer.state === 'claimed') { redirect('receipt', offer.receipt); return viewed; }
          if (offer.state !== 'held') return unavailableOffer(offer.state);
          const expires = new Intl.DateTimeFormat('en', {
            timeZone: offer.event.timezone, dateStyle: 'medium', timeStyle: 'short',
          }).format(offer.expires_at);
          writePage(res, 200, offer.event.title, `${schedule(offer.event)}
            <p role="status">A seat is held for you.</p><p>Claim by ${e(expires)} · ${e(offer.event.timezone)}.</p>
            <form method="post" action="${e(`${path}?offer=${offeredKey}`)}">
              <button class="rcp-cta" type="submit" name="claim" value="yes">Claim this seat</button>
            </form>`);
          return viewed;
        }
        const page = await service.page(id, shareKey);
        if (!page) return unavailable();
        if (!page.proof) {
          const copy = page.waitlist_full ? 'The waitlist is full.' : page.state === 'event_changed'
            ? 'Sign-ups are paused while the organizer reviews the session.' : 'Registration has ended.';
          writePage(res, 200, page.event.title, `${schedule(page.event)}<p role="status">${copy}</p>`);
          return viewed;
        }
        const availability = page.waitlist
          ? page.state === 'full' ? 'All seats are reserved.' : 'Available seats are offered in waitlist order.'
          : `${page.remaining} ${page.remaining === 1 ? 'seat left' : 'seats left'}`;
        writePage(res, 200, page.event.title, `
          ${schedule(page.event)}
          <p${page.waitlist ? ' role="status"' : ''}>${availability}</p>
          <form method="post" action="${e(link)}">
            <input type="hidden" name="proof" value="${e(page.proof)}">
            ${page.waitlist ? '<input type="hidden" name="action" value="waitlist">' : ''}
            <p class="rcp-field"><label for="visitor-name">Name</label>
              <input id="visitor-name" name="name" autocomplete="name" maxlength="100" required></p>
            <p class="rcp-field"><label for="visitor-email">Email</label>
              <input id="visitor-email" name="email" type="email" autocomplete="email" maxlength="254" required></p>
            <p>The organizer can see your name and email.</p>
            <button class="rcp-cta" type="submit">${page.waitlist ? 'Join waitlist' : 'Reserve one seat'}</button>
          </form>`);
        return viewed;
      }
      if (!verifyReceptionSameOrigin(req, trustProxy)
        || req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
        writePage(res, 403, 'This form could not be submitted', '<p>Open the organizer’s link and try again.</p>');
        return rejected;
      }
      const form = await readForm(req);
      if (!form) {
        writePage(res, 413, 'The response is too large', '<p>Open your link and try again.</p>');
        return rejected;
      }
      if (cancelKey !== null) {
        const proof = form.get('proof');
        if (form.size !== 1 || !proof) return unavailable();
        const result = service.cancelReservation(id, cancelKey, proof);
        if (result === 'unavailable') return unavailable();
        if (result === 'changed') return reviewReservation();
        redirect('receipt', ownReceipt);
        return { action_taken: 'submit', outcome: 'ok' };
      }
      if (offeredKey !== null) {
        if (form.size !== 1 || form.get('claim') !== 'yes') return unavailable();
        const result = service.claimOffer(id, offeredKey);
        if (result.kind !== 'confirmed') return unavailableOffer(result.kind);
        redirect('receipt', result.receipt);
        return { action_taken: 'submit', outcome: 'ok' };
      }
      const joining = form.get('action') === 'waitlist';
      const proof = form.get('proof') ?? '', name = form.get('name') ?? '', email = form.get('email') ?? '';
      const result = form.size !== (joining ? 4 : 3) ? { kind: 'invalid' } as const
        : joining ? service.joinWaitlist(id, shareKey, proof, name, email) : service.reserve(id, shareKey, proof, name, email);
      if (result.kind === 'unavailable') return unavailable();
      if (result.kind === 'confirmed' || result.kind === 'waiting') {
        redirect(result.kind === 'waiting' ? 'waiting' : 'receipt', result.receipt);
        return { action_taken: 'submit', outcome: 'ok' };
      }
      const copy = {
        full: 'All seats are reserved.',
        waitlist: 'Available seats are offered in waitlist order. Open the sign-up to join the waitlist.',
        seat_available: 'A seat is available. Open the sign-up to reserve it.',
        waitlist_full: 'The waitlist is full.',
        event_changed: 'Sign-ups are paused while the organizer reviews the session.',
        expired_form: 'This form expired. Open the sign-up to try again.',
        invalid: 'Enter your name and a valid email address.',
        already_used: 'Use your confirmation link if you already signed up, or check with the organizer.',
        already_registered: 'Use your confirmation link if you already signed up, or check with the organizer.',
      }[result.kind];
      writePage(res, result.kind === 'invalid' ? 400 : 409, joining ? 'Could not join the waitlist' : 'This seat could not be reserved',
        `<p role="alert">${e(copy)}</p><p><a class="rcp-link" href="${e(link)}">Back to sign-up</a></p>`);
      return rejected;
    } catch (error) {
      if (!(error instanceof RpcError) || (error.code !== 'server_locked' && error.code !== 'not_configured')) throw error;
      writePage(res, 503, 'The sign-up is temporarily unavailable', '<p>Try your link again later.</p>');
      return rejected;
    }
  };
