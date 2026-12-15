import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  INTAKE_DETAILS_TEXT_MAX, RECEPTION_INTAKE_DETAILS_PATH, type ReceptionAccessAction, type ReceptionAccessOutcome,
} from '@recued/contracts';
import { createBoundedNonceStore } from '../../../bounded-nonce-store.js';
import type { IntakeDetails } from '../../../reception-intake-details.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { htmlEscape as e } from './reception-page-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';

export const RECEPTION_INTAKE_DETAILS_ACCESS_ID = '__intake_details__';
const MAX_BODY_BYTES = INTAKE_DETAILS_TEXT_MAX * 9 + 2_048;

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

const write = (res: ServerResponse, status: number, title: string, content: string): void => {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store, max-age=0',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex, nofollow',
  });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title>
    <link rel="stylesheet" href="${RECEPTION_PAGE_STYLE_SRC}"></head>
    <body><main class="rcp-shell"><div class="rcp-card"><h1 class="rcp-name">${e(title)}</h1>${content}</div></main></body></html>`);
};

export const createIntakeDetailsHandler = (details: IntakeDetails, now: () => number, trustProxy: boolean) => {
  const nonces = createBoundedNonceStore<true>({ ttlMs: 30 * 60_000, maxPerScope: 8 });
  return async (req: IncomingMessage, res: ServerResponse): Promise<{ action_taken: ReceptionAccessAction; outcome: ReceptionAccessOutcome }> => {
    const [path, query] = (req.url ?? '').split('?', 2);
    const submissionId = path?.startsWith(RECEPTION_INTAKE_DETAILS_PATH + '/')
      ? path.slice(RECEPTION_INTAKE_DETAILS_PATH.length + 1) : '';
    const params = new URLSearchParams(query);
    const tokens = params.getAll('t');
    const secret = tokens.length === 1 ? tokens[0]! : '';
    const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
    const unavailable = () => {
      req.resume();
      write(res, 404, 'This link is unavailable', '<p>Contact the form owner if you need to add details to your request.</p>');
      return rejected;
    };
    const received = () => write(res, 200, 'Details received', '<p>The form owner can review the details with your original request.</p>');
    if (req.method !== 'GET' && req.method !== 'POST') {
      write(res, 405, 'Open your Add details link', '<p>Use the link from your receipt.</p>');
      return rejected;
    }
    try {
      const state = details.publicState(submissionId, secret);
      if (state === 'closed') return unavailable();
      const action = `${RECEPTION_INTAKE_DETAILS_PATH}/${submissionId}?t=${secret}`;
      const render = (status = 200, error = '', text = '') => {
        const nonce = nonces.issue(submissionId, now(), true);
        write(res, status, 'Add details', `
          <p>Send one text update for your original request.</p>
          ${error ? `<p class="rcp-error-summary" role="alert">${e(error)}</p>` : ''}
          <form method="post" action="${e(action)}">
            <input type="hidden" name="nonce" value="${e(nonce)}">
            <div class="rcp-field"><label for="intake-details-text">Additional details</label>
              <textarea name="text" id="intake-details-text" rows="5" maxlength="${INTAKE_DETAILS_TEXT_MAX}" required>${e(text)}</textarea>
            </div>
            <button type="submit" class="rcp-cta">Send details</button>
          </form>`);
      };
      if (req.method === 'GET') {
        if (state === 'received') received(); else render();
        return { action_taken: 'view', outcome: 'ok' };
      }
      if (!verifyReceptionSameOrigin(req, trustProxy)
        || req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
        req.resume();
        write(res, 403, 'Details could not be sent', '<p>Open your Add details link and try again.</p>');
        return rejected;
      }
      if (state === 'received') {
        req.resume(); received();
        return { action_taken: 'submit', outcome: 'ok' };
      }
      const form = await readForm(req);
      if (!form) {
        render(413, 'Your update is too long. Shorten it and try again.');
        return rejected;
      }
      const values = form.getAll('text'), nonce = form.getAll('nonce');
      if ([...form.keys()].some(key => key !== 'text' && key !== 'nonce') || values.length !== 1
        || !values[0]!.trim() || values[0]!.length > INTAKE_DETAILS_TEXT_MAX || values[0]!.includes('\0')) {
        render(400, `Enter up to ${INTAKE_DETAILS_TEXT_MAX} characters of text.`);
        return rejected;
      }
      if (nonce.length !== 1 || nonces.consume(submissionId, nonce[0]!, now()) === null) {
        if (details.publicState(submissionId, secret) === 'received') {
          received();
          return { action_taken: 'submit', outcome: 'ok' };
        }
        render(409, 'This form expired. Review your message and send it again.', values[0]);
        return rejected;
      }
      const result = details.submit(submissionId, secret, values[0]!);
      if (result === 'closed') return unavailable();
      if (result === 'invalid') {
        render(400, 'Review your message and try again.');
        return rejected;
      }
      received();
      return { action_taken: 'submit', outcome: 'ok' };
    } catch {
      req.resume();
      write(res, 503, 'Add details is temporarily unavailable', '<p>Keep your receipt and try the link again later.</p>');
      return rejected;
    }
  };
};
