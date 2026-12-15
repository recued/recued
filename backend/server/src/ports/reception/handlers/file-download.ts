import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  FILE_DOWNLOAD_SET_MAX_FILES, RECEPTION_FILE_DOWNLOAD_PATH, RECEPTION_FILE_DOWNLOAD_SET_PATH, type ReceptionAccessOutcome,
} from '@recued/contracts';
import { sanitizeFileDisplayName } from '../../../collections/file/inbound-file-collection.js';
import type { StagedPlaintext } from '../../../collections/file/staged-plaintext.js';
import type { FileDownloadLinks } from '../../../file-download-links.js';
import { newRecipientBrowserToken } from '../../../reception-recipient-verification.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { writeReceptionLinkHtmlResponse } from './reception-link-response.js';
import { htmlEscape } from './reception-page-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';
import { readRecipientBrowser, readRecipientForm, setRecipientBrowser } from './recipient-verification-http.js';

export const RECEPTION_FILE_DOWNLOAD_ACCESS_ID = 'reception-file-download';

const contentDisposition = (filename: string): string => {
  const safe = Buffer.from(sanitizeFileDisplayName(filename), 'utf8').toString('utf8');
  const ascii = safe.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
};

async function* chunks(file: StagedPlaintext) {
  const chunkSize = 256 * 1024;
  for (let offset = 0; offset < file.size_bytes; offset += chunkSize)
    yield await file.read(offset, Math.min(chunkSize, file.size_bytes - offset));
}

export const writeReceptionFileDownload = async (res: ServerResponse, file: StagedPlaintext, filename: string) => {
  if (res.destroyed) return false;
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': contentDisposition(filename),
    'Content-Length': String(file.size_bytes),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
  await pipeline(Readable.from(chunks(file), { objectMode: false }), res);
  return res.writableFinished;
};

const writeSharedFilesHtml = (res: ServerResponse, content: string, status = 200, title = 'Shared files'): void => {
  if (res.destroyed) return;
  res.setHeader('content-security-policy', "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('x-robots-tag', 'noindex, nofollow');
  writeReceptionLinkHtmlResponse(res, `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(title)}</title>
    <link rel="stylesheet" href="${RECEPTION_PAGE_STYLE_SRC}"></head>
    <body><main class="rcp-shell"><div class="rcp-card"><h1 class="rcp-name">${htmlEscape(title)}</h1>
    ${content}</div></main></body></html>`, status);
};

const writeSharedFilesPage = (
  res: ServerResponse, path: string, bearer: string, files: ReturnType<FileDownloadLinks['setMembers']>, unavailable: boolean,
  note?: ReturnType<FileDownloadLinks['sharedNote']>,
): void => {
  const links = files.map(file => {
    const revision = file.revision ? `&v=${file.revision}` : '';
    const href = htmlEscape(`${path}/${file.file_index}?t=${bearer}${revision}`);
    return `<li><a class="rcp-link" href="${href}">${htmlEscape(file.filename)}</a></li>`;
  }).join('');
  const content = note ? `<article class="rcp-section rcp-shared-note">${htmlEscape(note.body)}</article>`
    : '<p class="rcp-tagline">Choose a file to download.</p>';
  writeSharedFilesHtml(res, `${content}
    ${links ? `${note ? '<h2 class="rcp-section">Files</h2>' : ''}<ul class="rcp-section rcp-download-files">${links}</ul>` : ''}
    ${unavailable ? '<p>Some shared files are unavailable.</p>' : ''}`, 200, note?.title);
};

const writeRecipientPage = (
  res: ServerResponse, url: string, browser: string, waiting: boolean, notice = '', status = 200,
): void => {
  const input = waiting ? `<label for="download-code">Verification code</label>
    <input id="download-code" name="code" inputmode="numeric" autocomplete="one-time-code"
      required pattern="[0-9]{6}" maxlength="6">` : '';
  writeSharedFilesHtml(res, `
    <p class="rcp-tagline">${waiting
      ? 'Enter the six-digit code sent to the inbox named for this link.'
      : 'Request a code to verify access to this file. Recued will send it to the inbox named for this link.'}</p>
    ${notice ? `<p role="status">${htmlEscape(notice)}</p>` : ''}
    <form method="post" action="${htmlEscape(url)}" class="rcp-section">
      <input type="hidden" name="form_token" value="${htmlEscape(browser)}">
      ${input}
      ${waiting ? '<button class="rcp-button" name="action" value="verify">Verify code</button>' : ''}
      <button class="rcp-button" name="action" value="send" formnovalidate>${waiting ? 'Send another code' : 'Email a code'}</button>
    </form>`, status, 'Verify to download');
};

export const createFileDownloadHandler = (links: FileDownloadLinks, options: {
  retryAfterSeconds: (linkId: string) => number | undefined;
  isPaused: () => boolean;
  trustProxy?: boolean;
}) => async (req: IncomingMessage, res: ServerResponse): Promise<{
  action_taken: 'view' | 'reject' | 'rate_limited';
  outcome: ReceptionAccessOutcome;
}> => {
  const reply = (status: number, body: string) => {
    if (res.destroyed) return;
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    });
    res.end(body);
  };
  const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
  const unavailable = () => {
    reply(404, 'This download link is no longer available.');
    return { action_taken: 'reject', outcome: 'invalid_token' } as const;
  };
  const paused = () => {
    reply(503, 'The server is paused. Try again later.');
    return rejected;
  };
  const rateLimit = (key: string) => {
    const retryAfter = options.retryAfterSeconds(key);
    if (retryAfter === undefined) return;
    res.setHeader('Retry-After', String(retryAfter));
    reply(429, 'Too many downloads. Try again later.');
    return { action_taken: 'rate_limited', outcome: 'rate_limited' } as const;
  };

  const viewed = { action_taken: 'view', outcome: 'ok' } as const;
  const wrongMethod = (allow = 'GET') => {
    res.setHeader('Allow', allow);
    reply(405, 'This link accepts browser downloads.');
    return rejected;
  };
  if (req.method !== 'GET' && req.method !== 'POST') return wrongMethod();
  const [pathname = '', query = ''] = (req.url ?? '').split('?', 2);
  const fromSet = pathname.startsWith(`${RECEPTION_FILE_DOWNLOAD_SET_PATH}/`);
  if (fromSet && req.method === 'POST') return wrongMethod();
  const prefix = fromSet ? RECEPTION_FILE_DOWNLOAD_SET_PATH : RECEPTION_FILE_DOWNLOAD_PATH;
  if (!pathname.startsWith(`${prefix}/`)) return unavailable();
  const [id = '', index, ...extra] = pathname.slice(prefix.length + 1).split('/');
  if (extra.length || (index !== undefined && (!fromSet || !/^(0|[1-9][0-9]*)$/.test(index)
    || Number(index) >= FILE_DOWNLOAD_SET_MAX_FILES))) return unavailable();
  const params = new URLSearchParams(query);
  const tokens = params.getAll('t');
  if (tokens.length !== 1) return unavailable();
  const revisions = fromSet && index !== undefined ? params.getAll('v') : [];
  if (revisions.length > 1 || (revisions[0] !== undefined && !/^[A-Za-z0-9_-]{22}$/.test(revisions[0]))) return unavailable();
  const revision = revisions[0] ?? '';

  let prepared: Awaited<ReturnType<FileDownloadLinks['prepare']>> = null;
  try {
    const bearer = tokens[0]!;
    const browser = fromSet ? undefined : readRecipientBrowser(req, 'download', id);
    const authorized = () => fromSet ? links.authorizeSet(id, bearer) : !!links.authorize(id, bearer, browser);
    if (fromSet && !authorized()) return unavailable();
    if (fromSet && index === undefined) {
      const limited = rateLimit(id);
      if (limited) return limited;
      if (options.isPaused()) return paused();
      const note = links.sharedNote(id);
      const members = links.setMembers(id);
      const files = members.filter(links.versionAvailable);
      if (files.length === 0 && !note) return unavailable();
      writeSharedFilesPage(res, pathname, bearer, files, files.length < members.length, note);
      return { action_taken: 'view', outcome: 'ok' };
    }
    const memberChanged = () => {
      const href = htmlEscape(`${RECEPTION_FILE_DOWNLOAD_SET_PATH}/${id}?t=${bearer}`);
      writeSharedFilesHtml(res, `<p>This shared file has a replacement version.</p>
        <p><a class="rcp-link" href="${href}">Reopen the shared page</a></p>`, 410);
      return rejected;
    };
    const row = fromSet ? links.setMember(id, Number(index)) : links.authorize(id, bearer, browser);
    const verifiedUrl = `${pathname}?t=${bearer}`;
    if (!row && !fromSet) {
      const formToken = browser ?? newRecipientBrowserToken();
      const state = links.recipientState(id, bearer, formToken);
      if (!state) return unavailable();
      const limited = rateLimit(id);
      if (limited) return limited;
      if (options.isPaused()) return paused();
      if (req.method === 'GET') {
        if (!browser) setRecipientBrowser(res, 'download', id, formToken);
        writeRecipientPage(res, verifiedUrl, formToken, state.waiting);
        return viewed;
      }
      if (!browser || !verifyReceptionSameOrigin(req, options.trustProxy)) {
        reply(403, 'Reopen the link and submit the verification form.');
        return rejected;
      }
      const form = await readRecipientForm(req);
      const actions = form?.getAll('action') ?? [];
      const nonces = form?.getAll('form_token') ?? [];
      if (nonces.length !== 1 || nonces[0] !== browser || actions.length !== 1) {
        reply(403, 'Reopen the link and submit the verification form.');
        return rejected;
      }
      if (options.isPaused()) return paused();
      if (actions[0] === 'send') {
        const delivery = await links.requestRecipientCode(id, bearer, browser, options.isPaused);
        if (options.isPaused()) return paused();
        const current = links.recipientState(id, bearer, browser);
        if (!current) return unavailable();
        if (!delivery) {
          writeRecipientPage(res, verifiedUrl, browser, current.waiting, 'A code could not be sent right now. Try again later.', 503);
          return rejected;
        }
        if ('retryAfter' in delivery) {
          res.setHeader('Retry-After', String(delivery.retryAfter));
          writeRecipientPage(res, verifiedUrl, browser, current.waiting, 'Please wait before requesting another code.', 429);
          return { action_taken: 'rate_limited', outcome: 'rate_limited' };
        }
        setRecipientBrowser(res, 'download', id, browser);
        writeRecipientPage(res, verifiedUrl, browser, current.waiting, delivery.deliveryConfirmed
          ? 'Code sent.' : 'Delivery could not be confirmed. If you receive a code, you can still enter it here.');
        return viewed;
      }
      if (actions[0] !== 'verify' || form?.getAll('code').length !== 1) {
        reply(400, 'Submit the verification form.');
        return rejected;
      }
      const verified = links.verifyRecipientCode(id, bearer, browser, form.get('code')!.trim());
      if (!verified) {
        const current = links.recipientState(id, bearer, browser);
        if (!current) return unavailable();
        writeRecipientPage(res, verifiedUrl, browser, current.waiting, 'That code is incorrect or expired.', 422);
        return rejected;
      }
      setRecipientBrowser(res, 'download', id, verified.token, verified.maxAge);
      res.writeHead(303, { Location: verifiedUrl, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end();
      return viewed;
    }
    if (!row) return unavailable();
    if (req.method === 'POST') return wrongMethod();
    const limited = rateLimit(fromSet ? `${id}/${index}` : id);
    if (limited) return limited;
    if (options.isPaused()) return paused();
    if ('recipient_sealed' in row && row.recipient_sealed !== null && params.get('download') !== '1') {
      if (!links.versionAvailable(row)) return unavailable();
      writeSharedFilesHtml(res, `<p class="rcp-tagline">${htmlEscape(row.filename)}</p>
        <a class="rcp-button" href="${htmlEscape(`${verifiedUrl}&download=1`)}">Download file</a>`, 200, 'Ready to download');
      return viewed;
    }
    if ('revision' in row && row.revision !== revision) return memberChanged();
    prepared = await links.prepare(row);
    // A replacement or revocation can land while the file is staged.
    // Recheck the grant and the exact member before releasing bytes.
    if (!authorized()) return unavailable();
    if (options.isPaused()) return paused();
    if (fromSet) {
      const member = links.setMember(id, Number(index));
      if (!member) return unavailable();
      if (member.revision !== revision) return memberChanged();
    }
    if (!prepared || !links.versionAvailable(row)) return unavailable();
    if (!await writeReceptionFileDownload(res, prepared.file, row.filename)) return rejected;
    try {
      links.recordCompletedDownload(id, row);
    } catch (error) {
      // The response has already finished. A history write failure must not
      // change its result or attempt to write to the completed response.
      console.warn('[reception] Could not record a completed file download.', error);
    }
    return { action_taken: 'view', outcome: 'ok' };
  } catch {
    if (res.headersSent) res.destroy();
    else reply(503, 'The download is temporarily unavailable. Try again later.');
    return rejected;
  } finally {
    await prepared?.dispose();
  }
};
