import type { IncomingMessage, ServerResponse } from 'node:http';
import { RECEPTION_CALENDAR_BUSY_PATH } from '@recued/contracts';
import type { CalendarBusyShares } from '../../../calendar-busy-share.js';

export const RECEPTION_CALENDAR_BUSY_ACCESS_ID = 'reception-calendar-busy';

export const createCalendarBusyHandler = (
  links: Pick<CalendarBusyShares, 'authorize'>,
  retryAfterSeconds: (linkId: string) => number | undefined,
) => (req: IncomingMessage, res: ServerResponse) => {
  const reply = (status: number, body: string, contentType = 'text/plain; charset=utf-8') => {
    res.writeHead(status, {
      'content-type': contentType,
      'content-length': String(Buffer.byteLength(body)),
      'cache-control': 'no-store, max-age=0',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
  const missing = () => {
    reply(404, 'This calendar subscription is unavailable.');
    return { action_taken: 'reject', outcome: 'invalid_token' } as const;
  };

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    reply(405, 'Use this link to subscribe to busy times.');
    return rejected;
  }

  const [path = '', query] = (req.url ?? '').split('?', 2);
  const prefix = RECEPTION_CALENDAR_BUSY_PATH + '/';
  if (!path.startsWith(prefix) || !path.endsWith('.ics')) return missing();
  const id = path.slice(prefix.length, -4);
  const [bearer, ...otherTokens] = new URLSearchParams(query).getAll('t');
  if (!bearer || otherTokens.length) return missing();

  try {
    const render = links.authorize(id, bearer);
    if (!render) return missing();
    const retry = retryAfterSeconds(id);
    if (retry !== undefined) {
      res.setHeader('Retry-After', String(retry));
      reply(429, 'Try this calendar subscription again later.');
      return { action_taken: 'rate_limited', outcome: 'rate_limited' } as const;
    }
    const ics = render();
    reply(200, ics, 'text/calendar; charset=utf-8');
    return { action_taken: 'view', outcome: 'ok' } as const;
  } catch {
    reply(503, 'Busy times are temporarily unavailable. Try again later.');
    return rejected;
  }
};
