import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  RECEPTION_TASK_HANDOFF_PATH, TASK_HANDOFF_NOTE_MAX, taskHandoffDueText, type ReceptionAccessAction, type ReceptionAccessOutcome,
} from '@recued/contracts';
import { createBoundedNonceStore } from '../../../bounded-nonce-store.js';
import type { TaskHandoffs } from '../../../task-handoffs.js';
import { RECEPTION_PAGE_STYLE_SRC } from '../static-assets.js';
import { htmlEscape as e } from './reception-page-render.js';
import { verifyReceptionSameOrigin } from './same-origin.js';

export const RECEPTION_TASK_HANDOFF_ACCESS_ID = '__task_handoff__';
// The form includes a URL-encoded Unicode note and a nonce.
const maxBodyBytes = TASK_HANDOFF_NOTE_MAX * 9 + 256;

const readForm = (req: IncomingMessage): Promise<URLSearchParams | null> => new Promise(resolve => {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    req.resume();
    resolve(null);
    return;
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  req.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= maxBodyBytes) chunks.push(chunk);
    else resolve(null);
  });
  req.on('end', () => resolve(bytes <= maxBodyBytes ? new URLSearchParams(Buffer.concat(chunks).toString('utf8')) : null));
  req.on('aborted', () => resolve(null));
  req.on('error', () => resolve(null));
});

const writePage = (res: ServerResponse, code: number, title: string, content: string): void => {
  if (res.destroyed) return;
  res.writeHead(code, {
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
    <body><main class="rcp-shell"><div class="rcp-card"><h1 class="rcp-name">${e(title)}</h1>
    ${content}</div></main></body></html>`);
};

const responseForm = (action: string, nonce: string, completion: boolean, entered: string, member?: string): string => {
  const noteId = member ? `completion-note-${member}` : 'completion-note';
  return `<form method="post" action="${e(action)}">
    <input type="hidden" name="nonce" value="${e(nonce)}">
    ${member ? `<input type="hidden" name="member" value="${e(member)}">` : ''}
    ${completion ? `<div class="rcp-field"><label for="${e(noteId)}">What did you complete?</label>
      <textarea id="${e(noteId)}" name="completion_note" rows="4" maxlength="${TASK_HANDOFF_NOTE_MAX}" required>${e(entered)}</textarea></div>
      <button class="rcp-cta" type="submit">Report done</button>`
      : `<button class="rcp-cta" name="decision" value="accepted" type="submit">Accept handoff</button>
      <button class="rcp-cta" name="decision" value="declined" type="submit">Decline handoff</button>`}
  </form>`;
};

const taskDue = (at: number | null): string => at === null ? taskHandoffDueText(at) : `Due ${taskHandoffDueText(at)}`;

export const createTaskHandoffHandler = (handoffs: TaskHandoffs, options: {
  now(): number;
  trustProxy: boolean;
  isPaused(): boolean;
  retryAfterSeconds(id: string): number | undefined;
}) => {
  const nonces = createBoundedNonceStore<'decision' | 'completion'>({ ttlMs: 30 * 60_000, maxPerScope: 8 });
  const rejected = { action_taken: 'reject', outcome: 'rejected' } as const;
  const viewed = { action_taken: 'view', outcome: 'ok' } as const;
  const submitted = { action_taken: 'submit', outcome: 'ok' } as const;
  const closed = (res: ServerResponse) => {
    writePage(res, 404, 'This handoff is closed', '<p>Ask the task owner for a current link.</p>');
    return rejected;
  };
  const limited = (res: ServerResponse, id: string) => {
    const retry = options.retryAfterSeconds(id);
    if (retry === undefined) return undefined;
    res.setHeader('retry-after', String(retry));
    writePage(res, 429, 'Too many requests', '<p>Try opening the handoff again in a moment.</p>');
    return { action_taken: 'rate_limited', outcome: 'rate_limited' } as const;
  };
  const batch = async (req: IncomingMessage, res: ServerResponse, id: string, token: string) => {
    const read = () => handoffs.publicReadBatch(id, token);
    const first = read();
    if (!first) return closed(res);
    const limit = limited(res, id);
    if (limit) return limit;
    const action = `${RECEPTION_TASK_HANDOFF_PATH}/batch/${id}?t=${token}`;
    const render = (view: NonNullable<typeof first>, error = '', member = '', entered = '') => {
      const items = view.items.map(item => {
        if (item.state === 'closed') return '<section><h2>Task unavailable</h2></section>';
        const title = `handoff-task-${item.id}`;
        const form = item.state === 'pending' || item.state === 'reportable'
          ? responseForm(action, nonces.issue(`${id}/${item.id}`, options.now(), item.state === 'pending' ? 'decision' : 'completion'),
            item.state === 'reportable', item.id === member ? entered : '', item.id)
          : '';
        const status = item.state === 'reported' ? 'Completion reported' : item.state === 'declined' ? 'Handoff declined'
          : item.state === 'pending' ? '' : 'Handoff accepted';
        return `<section aria-labelledby="${e(title)}"><h2 id="${e(title)}">${e(item.title)}</h2>
          <p>${e(taskDue(item.due_at))}</p>${status ? `<p>${status}</p>` : ''}${form}</section>`;
      });
      writePage(res, error ? 400 : 200, 'Task handoff', `${view.note ? `<p>${e(view.note).replaceAll('\n', '<br>')}</p>` : ''}
        ${error ? `<p class="rcp-error-summary" role="alert">${e(error)}</p>` : ''}${items.join('')}`);
    };
    if (req.method === 'GET') { render(first); return viewed; }
    if (!verifyReceptionSameOrigin(req, options.trustProxy)) {
      writePage(res, 403, 'Reopen the handoff link', '<p>Submit your response from the handoff page.</p>');
      return rejected;
    }
    const form = await readForm(req);
    if (res.destroyed || req.aborted) return rejected;
    if (options.isPaused()) {
      writePage(res, 503, 'Handoff temporarily unavailable', '<p>Try again later.</p>');
      return rejected;
    }
    const current = read();
    if (!current) return closed(res);
    const member = form?.get('member') ?? '', item = current.items.find(task => task.id === member);
    const valid = form?.size === 3 && form.getAll('member').length === 1 && form.getAll('nonce').length === 1;
    if (!item || !valid) {
      render(current, 'Review the task before submitting a response.');
      return rejected;
    }
    if (item.state === 'reportable' && form.has('completion_note')) {
      const note = form.get('completion_note')!;
      if (form.getAll('completion_note').length !== 1 || nonces.consume(`${id}/${member}`, form.get('nonce')!, options.now())?.value !== 'completion') {
        render(current, 'Review the report and submit it again.', member, note.slice(0, TASK_HANDOFF_NOTE_MAX));
        return rejected;
      }
      const outcome = handoffs.publicReportBatchItem(id, token, member, note);
      if (outcome === 'invalid') {
        render(current, `Enter a completion note up to ${TASK_HANDOFF_NOTE_MAX} characters.`, member, note.slice(0, TASK_HANDOFF_NOTE_MAX));
        return rejected;
      }
      const updated = read();
      if (!updated) return closed(res);
      render(updated);
      return outcome === 'reported' ? submitted : viewed;
    }
    if (item.state !== 'pending') { render(current); return viewed; }
    const decision = form.get('decision');
    if ((decision !== 'accepted' && decision !== 'declined') || form.getAll('decision').length !== 1
      || nonces.consume(`${id}/${member}`, form.get('nonce')!, options.now())?.value !== 'decision') {
      render(current, 'Review the task before submitting a response.');
      return rejected;
    }
    const outcome = handoffs.publicRespondToBatchItem(id, token, member, decision);
    const updated = read();
    if (!updated) return closed(res);
    render(updated);
    return outcome === 'closed' ? viewed : { action_taken: decision === 'accepted' ? 'approve' : 'reject', outcome: 'ok' } as const;
  };
  return async (req: IncomingMessage, res: ServerResponse): Promise<{ action_taken: ReceptionAccessAction; outcome: ReceptionAccessOutcome }> => {
    const [path, query] = (req.url ?? '').split('?', 2);
    const id = path?.slice(RECEPTION_TASK_HANDOFF_PATH.length + 1) ?? '';
    const tokens = new URLSearchParams(query).getAll('t');
    const token = tokens.length === 1 ? tokens[0]! : '';
    const reject = rejected;
    const reported = () => writePage(res, 200, 'Completion reported', '<p>The task owner can review your report.</p>');
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('allow', 'GET, POST');
      writePage(res, 405, 'Open the handoff link', '<p>Use the link provided by the task owner.</p>');
      return reject;
    }
    try {
      if (id.startsWith('batch/')) return await batch(req, res, id.slice('batch/'.length), token);
      const first = handoffs.publicRead(id, token);
      if (first.state === 'closed') return closed(res);
      const limit = limited(res, id);
      if (limit) return limit;
      const render = (view: Exclude<typeof first, { state: 'closed' }>, error = '', entered = '') => {
        if (view.state === 'reported') return reported();
        if (view.state !== 'pending' && view.state !== 'reportable') {
          return writePage(res, 200, view.state === 'accepted' ? 'Handoff accepted' : 'Handoff declined',
            '<p>Your response has been recorded.</p>');
        }
        const completion = view.state === 'reportable';
        const nonce = nonces.issue(id, options.now(), completion ? 'completion' : 'decision');
        const action = `${RECEPTION_TASK_HANDOFF_PATH}/${id}?t=${token}`;
        writePage(res, error ? 400 : 200, completion ? 'Handoff accepted' : 'Task handoff', `<h2>${e(view.title)}</h2>
          <p>${e(taskDue(view.due_at))}</p>
          ${view.state === 'pending' && view.note ? `<p>${e(view.note).replaceAll('\n', '<br>')}</p>` : ''}
          ${error ? `<p class="rcp-error-summary" role="alert">${e(error)}</p>` : ''}
          ${responseForm(action, nonce, completion, entered)}`);
      };
      if (req.method === 'GET') {
        render(first);
        return viewed;
      }
      if (!verifyReceptionSameOrigin(req, options.trustProxy)) {
        writePage(res, 403, 'Reopen the handoff link', '<p>Submit your response from the handoff page.</p>');
        return reject;
      }
      const form = await readForm(req);
      if (res.destroyed || req.aborted) return reject;
      if (options.isPaused()) {
        writePage(res, 503, 'Handoff temporarily unavailable', '<p>Try again later.</p>');
        return reject;
      }
      const current = handoffs.publicRead(id, token);
      if (current.state === 'closed') return closed(res);
      const validForm = form?.size === 2 && form.getAll('nonce').length === 1;
      if (current.state === 'reportable' && !form?.has('decision')) {
        const note = form?.get('completion_note') ?? '';
        if (!validForm || form.getAll('completion_note').length !== 1
          || nonces.consume(id, form.get('nonce')!, options.now())?.value !== 'completion') {
          render(current, 'Review the report and submit it again.', note.slice(0, TASK_HANDOFF_NOTE_MAX));
          return reject;
        }
        const result = handoffs.publicReportDone(id, token, note);
        if (result === 'closed') return closed(res);
        if (result === 'invalid') {
          render(current, `Enter a completion note up to ${TASK_HANDOFF_NOTE_MAX} characters.`, note.slice(0, TASK_HANDOFF_NOTE_MAX));
          return reject;
        }
        reported();
        return { action_taken: 'submit', outcome: 'ok' };
      }
      if (current.state !== 'pending') {
        if (form?.has('completion_note') && current.state !== 'reported') return closed(res);
        render(current);
        return viewed;
      }
      const decision = form?.get('decision');
      if (!validForm || form.getAll('decision').length !== 1 || (decision !== 'accepted' && decision !== 'declined')
        || nonces.consume(id, form.get('nonce')!, options.now())?.value !== 'decision') {
        render(current, 'Review the handoff and choose your response again.');
        return reject;
      }
      const state = handoffs.publicRespond(id, token, decision);
      if (state === 'closed') return closed(res);
      const saved = handoffs.publicRead(id, token);
      render(saved.state === 'closed' ? { state } : saved);
      return { action_taken: decision === 'accepted' ? 'approve' : 'reject', outcome: 'ok' };
    } catch {
      writePage(res, 503, 'Handoff temporarily unavailable', '<p>Open the link again to check your response.</p>');
      return reject;
    }
  };
};
