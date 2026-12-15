import type { IncomingMessage, ServerResponse } from 'node:http';
import { RECEPTION_PROCEDURE_ACKNOWLEDGMENT_PATH, type ReceptionAccessAction, type ReceptionAccessOutcome } from '@recued/contracts';
import { createBoundedNonceStore } from '../../../bounded-nonce-store.js';
import type { ProcedureAcknowledgments } from '../../../procedure-acknowledgments.js';
import { newRecipientBrowserToken } from '../../../reception-recipient-verification.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { writeReceptionLinkHtmlResponse } from './reception-link-response.js';
import { htmlEscape as e } from './reception-page-render.js';
import { readRecipientBrowser, readRecipientForm, setRecipientBrowser } from './recipient-verification-http.js';
import { verifyReceptionSameOrigin } from './same-origin.js';

export const RECEPTION_PROCEDURE_ACKNOWLEDGMENT_ACCESS_ID = 'reception-procedure-acknowledgment';

const writePage = (res: ServerResponse, status: number, title: string, content: string): void => {
  if (res.destroyed) return;
  res.setHeader('content-security-policy', "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('x-robots-tag', 'noindex, nofollow');
  writeReceptionLinkHtmlResponse(res, `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title>
    <link rel="stylesheet" href="${RECEPTION_PAGE_STYLE_SRC}"></head>
    <body><main class="rcp-shell"><div class="rcp-card"><h1 class="rcp-name">${e(title)}</h1>
    ${content}</div></main></body></html>`, status);
};

const verificationPage = (
  res: ServerResponse, url: string, browser: string, waiting: boolean, message = '', status = 200,
): void => writePage(res, status, 'Verify your email', `
  <p class="rcp-tagline">${waiting ? 'Enter the six-digit code sent to your inbox.'
    : 'Recued will email a code to the recipient named for this request.'}</p>
  ${message ? `<p role="status">${e(message)}</p>` : ''}
  <form method="post" action="${e(url)}" class="rcp-section">
    <input type="hidden" name="form_token" value="${e(browser)}">
    ${waiting ? `<label for="procedure-code">Verification code</label>
      <input id="procedure-code" name="code" inputmode="numeric" autocomplete="one-time-code"
        required pattern="[0-9]{6}" maxlength="6">
      <button class="rcp-button" name="action" value="verify">Verify code</button>` : ''}
    <button class="rcp-button" name="action" value="send" formnovalidate>${waiting ? 'Send another code' : 'Email a code'}</button>
  </form>`);

export const createProcedureAcknowledgmentHandler = (acknowledgments: ProcedureAcknowledgments, options: {
  now: () => number;
  isPaused: () => boolean;
  trustProxy: boolean;
  retryAfterSeconds: (id: string) => number | undefined;
}) => {
  const nonces = createBoundedNonceStore<true>({ ttlMs: 15 * 60_000, maxPerScope: 6 });
  const viewed = { action_taken: 'view', outcome: 'ok' } as const;
  const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
  const submitted = { action_taken: 'submit', outcome: 'ok' } as const;

  return async (req: IncomingMessage, res: ServerResponse): Promise<{
    action_taken: ReceptionAccessAction;
    outcome: ReceptionAccessOutcome;
  }> => {
    const closed = () => {
      writePage(res, 404, 'Acknowledgment request unavailable', '<p>Ask the sender for a current request.</p>');
      return rejected;
    };
    const paused = () => {
      writePage(res, 503, 'Server paused', '<p>Try again later.</p>');
      return rejected;
    };
    const invalidForm = () => {
      writePage(res, 403, 'Open the request again', '<p>Use the form on the request page.</p>');
      return rejected;
    };
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      writePage(res, 405, 'Open the request in a browser', '');
      return rejected;
    }
    const [path = '', query = ''] = (req.url ?? '').split('?', 2);
    if (!path.startsWith(RECEPTION_PROCEDURE_ACKNOWLEDGMENT_PATH + '/')) return closed();
    const id = path.slice(RECEPTION_PROCEDURE_ACKNOWLEDGMENT_PATH.length + 1);
    const [bearer, ...extra] = new URLSearchParams(query).getAll('t');
    if (!/^[A-Za-z0-9_-]{22}$/.test(id) || !bearer || extra.length) return closed();
    try {
      const browser = readRecipientBrowser(req, 'procedure', id);
      const formToken = browser ?? newRecipientBrowserToken();
      const state = acknowledgments.recipientState(id, bearer, formToken);
      if (!state) return closed();
      const retry = options.retryAfterSeconds(id);
      if (retry !== undefined) {
        res.setHeader('Retry-After', String(retry));
        writePage(res, 429, 'Too many requests', '<p>Try again shortly.</p>');
        return { action_taken: 'rate_limited', outcome: 'rate_limited' };
      }
      if (options.isPaused()) return paused();
      const url = `${path}?t=${bearer}`;
      const goToRequest = () => {
        res.writeHead(303, { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end();
      };
      if (req.method === 'GET') {
        const verified = acknowledgments.readPublic(id, bearer, browser);
        if (!verified) {
          if (!browser) setRecipientBrowser(res, 'procedure', id, formToken);
          verificationPage(res, url, formToken, state.waiting);
          return viewed;
        }
        const { snapshot, acknowledged_at } = verified;
        const nonce = acknowledged_at === null ? nonces.issue(`${id}/${browser}`, options.now(), true) : null;
        const approved = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(snapshot.approved_at);
        writePage(res, 200, snapshot.title, `
          <p class="rcp-tagline">${snapshot.state === 'superseded' ? 'Previous revision · ' : ''}Approved ${e(approved)}</p>
          <article class="rcp-section rcp-shared-note">${e(snapshot.body)}</article>
          ${nonce ? `<form method="post" action="${e(url)}" class="rcp-section">
            <input type="hidden" name="nonce" value="${nonce}">
            <button class="rcp-button" name="action" value="acknowledge">Acknowledge</button>
          </form>` : '<p role="status">Acknowledgment recorded.</p>'}`);
        return viewed;
      }
      if (!browser || !verifyReceptionSameOrigin(req, options.trustProxy)) return invalidForm();
      const form = await readRecipientForm(req);
      const [action, ...additionalActions] = form?.getAll('action') ?? [];
      if (options.isPaused()) return paused();
      if (!action || additionalActions.length) return invalidForm();
      if (action === 'acknowledge') {
        const [nonce, ...others] = form?.getAll('nonce') ?? [];
        if (!nonce || others.length || !nonces.consume(`${id}/${browser}`, nonce, options.now())) return invalidForm();
        if (acknowledgments.acknowledge(id, bearer, browser) === undefined) return closed();
        goToRequest();
        return submitted;
      }
      const [token, ...duplicates] = form?.getAll('form_token') ?? [];
      if (token !== browser || duplicates.length || acknowledgments.readPublic(id, bearer, browser)) return invalidForm();
      if (action === 'send') {
        const delivery = await acknowledgments.requestCode(id, bearer, browser);
        if (options.isPaused()) return paused();
        const latest = acknowledgments.recipientState(id, bearer, browser);
        if (!latest) return closed();
        if (!delivery) {
          verificationPage(res, url, browser, latest.waiting, 'A code could not be sent right now. Ask the sender to check the request.', 503);
          return rejected;
        }
        if ('retryAfter' in delivery) {
          res.setHeader('Retry-After', String(delivery.retryAfter));
          verificationPage(res, url, browser, latest.waiting, 'Please wait before requesting another code.', 429);
          return { action_taken: 'rate_limited', outcome: 'rate_limited' };
        }
        setRecipientBrowser(res, 'procedure', id, browser);
        verificationPage(res, url, browser, latest.waiting, delivery.deliveryConfirmed
          ? 'Code sent.' : 'If you receive a code, you can enter it here.');
        return viewed;
      }
      const [code, ...otherCodes] = form?.getAll('code') ?? [];
      if (action !== 'verify' || !code || otherCodes.length) return invalidForm();
      const verified = acknowledgments.verifyCode(id, bearer, browser, code.trim());
      if (!verified) {
        const latest = acknowledgments.recipientState(id, bearer, browser);
        if (!latest) return closed();
        verificationPage(res, url, browser, latest.waiting, 'That code is incorrect or expired.', 422);
        return rejected;
      }
      setRecipientBrowser(res, 'procedure', id, verified.token, verified.maxAge);
      goToRequest();
      return viewed;
    } catch {
      return closed();
    }
  };
};
