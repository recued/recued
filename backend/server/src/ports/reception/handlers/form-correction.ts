import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DROP_LINK_ALLOWED_MIME_TYPES, DROP_LINK_SIZE_CAP_DEFAULT_BYTES,
  INTAKE_FORM_FIELDS_COUNT_MAX, INTAKE_FORM_VISITOR_TEXT_MAX, INTAKE_FORM_VISITOR_TEXTAREA_MAX,
  RECEPTION_FORM_CORRECTION_PATH, RpcError, intakeFormChoiceText,
  type ReceptionAccessAction, type ReceptionAccessOutcome,
} from '@recued/contracts';
import { createBoundedNonceStore } from '../../../bounded-nonce-store.js';
import type { FormResponseCorrections, PublicFormCorrection } from '../../../form-response-corrections.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { htmlEscape as e } from './reception-page-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';
import { IntakeAttachmentError, readIntakeAttachmentBody, type IntakeAttachmentStorage, type IntakeAttachmentUpload } from './intake-form-attachment.js';

export const RECEPTION_FORM_CORRECTION_ACCESS_ID = '__form_correction__';
// A UTF-16 unit can take nine bytes on the wire after UTF-8 and percent encoding.
const MAX_BODY_BYTES = INTAKE_FORM_FIELDS_COUNT_MAX * INTAKE_FORM_VISITOR_TEXTAREA_MAX * 9 + 4_096;
type OpenForm = Extract<PublicFormCorrection, { state: 'awaiting' }>;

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

const writePage = (res: ServerResponse, status: number, title: string, content: string): void => {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'cache-control': 'no-store, max-age=0',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow',
  });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title>
    <link rel="stylesheet" href="${RECEPTION_PAGE_STYLE_SRC}"></head>
    <body><main class="rcp-shell"><div class="rcp-card"><h1 class="rcp-name">${e(title)}</h1>${content}</div></main></body></html>`);
};

const fieldsHtml = (form: OpenForm, values: readonly string[]): string =>
  form.fields.map((field, index) => {
    const name = `answer-${index}`;
    const required = field.required ? ' required' : '';
    const value = values[index] ?? '';
    if (field.type === 'file') {
      return `<div class="rcp-field"><label for="${name}">${e(field.label)}</label>
        <input id="${name}" name="${name}" type="file" accept="${DROP_LINK_ALLOWED_MIME_TYPES.join(',')}" required>
        <p>Upload one PDF, image, or text file up to ${DROP_LINK_SIZE_CAP_DEFAULT_BYTES / 1024 ** 2} MB.</p></div>`;
    }
    const control = field.type === 'textarea'
      ? `<textarea id="${name}" name="${name}" rows="4" maxlength="${INTAKE_FORM_VISITOR_TEXTAREA_MAX}"${required}>\n${e(value)}</textarea>`
      : field.type === 'enum'
        ? `<select id="${name}" name="${name}"${required}><option value="">${field.required ? 'Choose an answer' : 'Leave blank'}</option>${
            field.values!.map(option => `<option value="${e(option)}"${option === value ? ' selected' : ''}>${e(intakeFormChoiceText(field, option))}</option>`).join('')
          }</select>`
        : `<input id="${name}" type="text" name="${name}" maxlength="${INTAKE_FORM_VISITOR_TEXT_MAX}" value="${e(value)}"${required}>`;
    return `<div class="rcp-field"><label for="${name}">${e(field.label)}</label>${control}</div>`;
  }).join('');

export const createFormCorrectionHandler = (
  corrections: FormResponseCorrections, now: () => number, trustProxy: boolean, storage?: IntakeAttachmentStorage,
) => {
  const nonces = createBoundedNonceStore<true>({ ttlMs: 30 * 60_000, maxPerScope: 8 });
  return async (req: IncomingMessage, res: ServerResponse): Promise<{ action_taken: ReceptionAccessAction; outcome: ReceptionAccessOutcome }> => {
    const [pathname, query] = (req.url ?? '').split('?', 2);
    const id = pathname?.startsWith(`${RECEPTION_FORM_CORRECTION_PATH}/`)
      ? pathname.slice(RECEPTION_FORM_CORRECTION_PATH.length + 1) : '';
    const tokens = new URLSearchParams(query).getAll('t');
    const token = tokens.length === 1 ? tokens[0]! : '';
    const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
    const unavailable = () => {
      writePage(res, 404, 'This correction link is unavailable', '<p>Ask the form owner for a current link.</p>');
      return rejected;
    };
    if (!id || !token) return unavailable();
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('allow', 'GET, POST');
      writePage(res, 405, 'Open the correction link', '<p>Use the link provided by the form owner.</p>');
      return rejected;
    }
    // These values are validated by publicForm before this path is rendered.
    const path = `${RECEPTION_FORM_CORRECTION_PATH}/${id}?t=${token}`;
    const renderForm = (form: OpenForm, status = 200, problem = '', values: readonly string[] = []) => {
      const nonce = nonces.issue(id, now(), true);
      writePage(res, status, 'Correct your answers', `
        ${problem ? `<p role="alert" class="rcp-error-summary">${e(problem)}</p>` : ''}
        ${form.message ? `<p class="rcp-tagline">${e(form.message)}</p>` : ''}
        <form method="post" action="${e(path)}"${form.fields.some(field => field.type === 'file') ? ' enctype="multipart/form-data"' : ''}>
          <input type="hidden" name="nonce" value="${e(nonce)}">
          ${fieldsHtml(form, values)}
          <button class="rcp-cta" type="submit">Submit correction</button>
        </form>`);
    };
    const receivedPage = () => writePage(res, 200, 'Correction received', '<p>The form owner can now review your answers.</p>');
    let upload: IntakeAttachmentUpload | undefined;
    try {
      if (req.method === 'GET') {
        const form = await corrections.publicForm(id, token);
        if (!form) return unavailable();
        if (form.state === 'received') receivedPage();
        else renderForm(form);
        return { action_taken: 'view', outcome: 'ok' };
      }
      if (!verifyReceptionSameOrigin(req, trustProxy)) {
        writePage(res, 403, 'Correction could not be submitted', '<p>Open your correction link and try again.</p>');
        return rejected;
      }
      const form = await corrections.publicForm(id, token);
      if (!form) return unavailable();
      if (form.state === 'received') { receivedPage(); return rejected; }
      const ids = form.fields.map((_field, index) => `answer-${index}`);
      const fileIndex = form.fields.findIndex(field => field.type === 'file');
      const allowed = new Set(['nonce', ...ids.filter((_, index) => index !== fileIndex)]);
      const consumeNonce = (nonce: string | null) => nonce !== null && nonces.consume(id, nonce, now()) !== null;
      let body: URLSearchParams | null;
      let fileNonceAccepted = false;
      if (fileIndex !== -1) {
        if (!storage) return unavailable();
        try {
          const parsed = await readIntakeAttachmentBody({
            req, fileField: ids[fileIndex]!, textFields: allowed, maxTextBytes: MAX_BODY_BYTES,
            storage, nonceField: 'nonce',
            authorizeFile: nonce => (fileNonceAccepted = consumeNonce(nonce)),
          });
          body = parsed.params;
          upload = parsed.upload;
        } catch (error) {
          req.resume();
          if (error instanceof IntakeAttachmentError) renderForm(form, error.status, error.message);
          else if (error instanceof Error && error.message === 'size_cap_exceeded') renderForm(form, 413, 'The attachment exceeds the size limit.');
          else renderForm(form, 400, 'The upload could not be read. Choose your file and try again.');
          return rejected;
        }
        if (!upload) {
          renderForm(form, 400, 'Choose a replacement file and submit again.');
          return rejected;
        }
      } else {
        if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
          writePage(res, 403, 'Correction could not be submitted', '<p>Open your correction link and try again.</p>');
          return rejected;
        }
        body = await readForm(req);
      }
      if (!body) {
        writePage(res, 413, 'Correction is too large', '<p>Open your correction link and shorten your answers.</p>');
        return rejected;
      }
      const values = ids.map((name, index) => index === fileIndex ? [''] : body.getAll(name));
      const nonce = body.getAll('nonce');
      if (nonce.length !== 1 || !(fileIndex === -1 ? consumeNonce(nonce[0]!) : fileNonceAccepted)) {
        renderForm(form, 409, 'This form expired. Review your answers and submit again.', values.map(entry => entry[0] ?? ''));
        return rejected;
      }
      if ([...body.keys()].some(key => !allowed.has(key)) || values.some(entry => entry.length !== 1)) {
        renderForm(form, 400, 'Answer the questions shown here and submit again.');
        return rejected;
      }
      const posted = values.map(entry => entry[0]!);
      const answers = Object.fromEntries(form.fields.flatMap((field, index) => index === fileIndex ? [] : [[field.name, posted[index]!]]));
      let result;
      try {
        result = await corrections.submit(id, token, answers, upload);
      } catch (error) {
        if (!(error instanceof IntakeAttachmentError)) throw error;
        renderForm(form, error.status, error.message, posted);
        return rejected;
      }
      if (result === 'closed') return unavailable();
      if (result === 'invalid') {
        renderForm(form, 400, 'Check the required answers, text length and available choices.', posted);
        return rejected;
      }
      res.writeHead(303, { location: path, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
      res.end();
      return result === 'saved' ? { action_taken: 'submit', outcome: 'ok' } : rejected;
    } catch (err) {
      if (!(err instanceof RpcError) || err.code !== 'server_locked' && err.code !== 'not_configured') throw err;
      writePage(res, 503, 'Correction is temporarily unavailable', '<p>Try your link again later.</p>');
      return rejected;
    } finally {
      await upload?.blob.dispose();
    }
  };
};
