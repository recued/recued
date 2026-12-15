import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AVAILABILITY_POLL_LIMITS, RECEPTION_AVAILABILITY_POLL_PATH, RpcError,
  type ReceptionAccessAction, type ReceptionAccessOutcome,
} from '@recued/contracts';
import { createBoundedNonceStore } from '../../../bounded-nonce-store.js';
import type { ReceptionAvailabilityPolls } from '../../../reception-availability-poll.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { htmlEscape as e } from './reception-page-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';

export const RECEPTION_POLL_ACCESS_ID = '__availability_poll__';
const MAX_BODY_BYTES = 2048;

const readForm = (req: IncomingMessage): Promise<URLSearchParams | null> => new Promise(resolve => {
  let bytes = 0;
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= MAX_BODY_BYTES) chunks.push(chunk);
    else resolve(null);
  });
  req.on('end', () => resolve(bytes <= MAX_BODY_BYTES ? new URLSearchParams(Buffer.concat(chunks).toString('utf8')) : null));
  req.on('error', () => resolve(null));
  req.on('aborted', () => resolve(null));
});

const writePage = (res: ServerResponse, status: number, title: string, content: string) => {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
  });
  res.end(`<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(title)}</title><link rel="stylesheet" href="${RECEPTION_PAGE_STYLE_SRC}">
    </head><body><main class="rcp-shell"><div class="rcp-card"><h1 class="rcp-name">${e(title)}</h1>
    ${content}</div></main></body></html>`);
};

export const createAvailabilityPollHandler = (polls: ReceptionAvailabilityPolls, now: () => number, trustProxy: boolean) => {
  type Ballot = NonNullable<Awaited<ReturnType<ReceptionAvailabilityPolls['ballot']>>>;
  const nonces = createBoundedNonceStore<Pick<Ballot, 'link_version' | 'ballot_version'>>({
    ttlMs: 30 * 60_000, maxPerScope: 8,
  });
  return async (req: IncomingMessage, res: ServerResponse): Promise<{ action_taken: ReceptionAccessAction; outcome: ReceptionAccessOutcome }> => {
    const raw = req.url ?? '';
    const [path, query] = raw.split('?', 2);
    const inviteId = path?.slice(RECEPTION_AVAILABILITY_POLL_PATH.length + 1) ?? '';
    const token = new URLSearchParams(query).get('t') ?? '';
    const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
    const unavailable = () => {
      writePage(res, 404, 'This link is unavailable', '<p class="rcp-tagline">Ask the organizer for a current link.</p>');
      return rejected;
    };
    if (!/^[A-Za-z0-9_-]{22}$/.test(inviteId) || !/^[A-Za-z0-9_-]{43}$/.test(token)) return unavailable();
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('allow', 'GET, POST');
      writePage(res, 405, 'Open the poll link', '<p class="rcp-tagline">Use the link provided by the organizer.</p>');
      return rejected;
    }
    const link = `${RECEPTION_AVAILABILITY_POLL_PATH}/${inviteId}?t=${token}`;
    const formPage = (ballot: Ballot, problem?: string, status = 200) => {
      if (!ballot.open) {
        writePage(res, 200, ballot.title, '<p class="rcp-tagline">The organizer has chosen a time. Responses are closed.</p>');
        return;
      }
      const nonce = nonces.issue(inviteId, now(), { link_version: ballot.link_version, ballot_version: ballot.ballot_version });
      const day = new Intl.DateTimeFormat('en', {
        timeZone: ballot.timezone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      });
      const clock = new Intl.DateTimeFormat('en', {
        timeZone: ballot.timezone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      });
      const times = ballot.times.map((time, index) => {
        const firstDay = day.format(time.start_at), lastDay = day.format(time.end_at);
        const end = `${firstDay === lastDay ? '' : `${lastDay}, `}${clock.format(time.end_at)}`;
        return `<p><label><input type="checkbox" name="time" value="${index}"${ballot.available_times?.includes(index) ? ' checked' : ''}>
          ${e(`${firstDay}, ${clock.format(time.start_at)} to ${end}`)}</label></p>`;
      }).join('');
      writePage(res, status, ballot.title, `
        ${problem ? `<p role="alert" class="rcp-error-summary">${e(problem)}</p>` : ballot.available_times !== null ? '<p role="status">Your response is saved. You can update it while voting is open.</p>' : ''}
        <p class="rcp-tagline">All times are shown in ${e(ballot.timezone)}.</p>
        <form method="post" action="${e(link)}">
          <input type="hidden" name="nonce" value="${e(nonce)}">
          <fieldset class="rcp-section"><legend>Which times can you make?</legend>
            ${times}
            <p><label><input type="checkbox" name="none" value="1"${ballot.available_times?.length === 0 ? ' checked' : ''}> None of these times work</label></p>
          </fieldset>
          <button class="rcp-cta" type="submit">Save availability</button>
        </form>`);
    };
    try {
      if (req.method === 'GET') {
        const ballot = await polls.ballot(inviteId, token);
        if (!ballot) return unavailable();
        formPage(ballot);
        return { action_taken: 'view', outcome: 'ok' };
      }
      if (!verifyReceptionSameOrigin(req, trustProxy)
        || req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
        writePage(res, 403, 'Response could not be saved', `<p><a class="rcp-link" href="${e(link)}">Open the poll again</a></p>`);
        return rejected;
      }
      const form = await readForm(req);
      if (!form) {
        writePage(res, 413, 'Response too large', '<p class="rcp-tagline">Open the poll link again to try another response.</p>');
        return rejected;
      }
      const ballot = await polls.ballot(inviteId, token);
      if (!ballot) return unavailable();
      if (!ballot.open) { formPage(ballot); return rejected; }
      const stamp = nonces.consume(inviteId, form.get('nonce') ?? '', now());
      if (!stamp) { formPage(ballot, 'This form expired. Review the times and save again.', 409); return rejected; }
      const selected = form.getAll('time');
      const none = form.getAll('none');
      if (selected.length > AVAILABILITY_POLL_LIMITS.max_times
        || selected.some(value => !/^[0-4]$/.test(value) || Number(value) >= ballot.times.length)
        || (selected.length ? none.length > 0 : none.length !== 1 || none[0] !== '1')) {
        formPage(ballot, 'Select the times that work for you, or select “None of these times work”.', 400);
        return rejected;
      }
      const mask = selected.reduce((bits, value) => bits | (1 << Number(value)), 0);
      const result = polls.vote(inviteId, token, stamp.value, mask);
      if (result === 'closed') return unavailable();
      if (result === 'stale') {
        const current = await polls.ballot(inviteId, token);
        if (!current) return unavailable();
        formPage(current, 'Your response changed. Review the current choices and save again.', 409);
        return rejected;
      }
      res.writeHead(303, { location: link });
      res.end();
      return { action_taken: 'submit', outcome: 'ok' };
    } catch (error) {
      if (!(error instanceof RpcError) || (error.code !== 'server_locked' && error.code !== 'not_configured')) throw error;
      writePage(res, 503, 'The poll is temporarily unavailable', '<p class="rcp-tagline">Try your link again later.</p>');
      return rejected;
    }
  };
};
