import { INTAKE_REPLY_PAGE_SIZE, intakeReplyHref, type IntakeReplySummary, type ServerRpcRegistry } from '@recued/contracts';
import { badge, button } from '@recued/ui-shared/primitives';
import { e } from '@recued/ui-shared/template';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export const dateLabel = (date: string) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeZone: 'UTC',
}).format(Date.parse(date));
export const timeLabel = (time: number) => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short',
}).format(time);
export const replyStatus = (row: IntakeReplySummary): string => {
  if (row.status === 'replied') return 'Reply confirmed';
  if (row.status === 'handled_elsewhere') return 'Response recorded';
  if (row.status === 'sending') return 'Mail outcome pending';
  return row.overdue ? 'Overdue' : 'Awaiting reply';
};
export const errorText = (cause: unknown): string => {
  const error = classifyRpcError(cause);
  return error.code === 'unknown_method' ? 'This server does not support reply deadlines yet.' : error.copy;
};

interface QueuePosition {
  offset: number;
  scrollTop: number;
  request?: { id: string; index: number; following: string[] };
}

// Hash routes remount as users leave or return to the queue. History entries
// carry the position, scoped to the current shell so another pairing ignores it.
const shellScopes = new WeakMap<HTMLElement, string>();
const queueHistory = (shell: HTMLElement) => {
  const view = shell.ownerDocument.defaultView;
  let scope = shellScopes.get(shell);
  if (scope === undefined) {
    scope = view?.crypto?.randomUUID?.() ?? String(Math.random());
    shellScopes.set(shell, scope);
  }
  const read = (): QueuePosition | undefined => {
    const state = view?.history.state?.recuedIntakeReplyQueue as { scope: string; hash: string; position: QueuePosition } | undefined;
    if (!state || state.scope !== scope || state.hash !== view?.location.hash) return;
    const position = state.position;
    if (!position || !Number.isSafeInteger(position.offset) || position.offset < 0
      || position.offset > Number.MAX_SAFE_INTEGER - INTAKE_REPLY_PAGE_SIZE
      || !Number.isFinite(position.scrollTop) || position.scrollTop < 0) return;
    const request = position.request;
    if (request && (typeof request.id !== 'string' || !Number.isInteger(request.index)
      || request.index < 0 || request.index >= INTAKE_REPLY_PAGE_SIZE || !Array.isArray(request.following)
      || request.following.length > INTAKE_REPLY_PAGE_SIZE || !request.following.every(id => typeof id === 'string'))) return;
    return position;
  };
  const replace = (position: QueuePosition): void => {
    if (!view) return;
    try {
      view.history.replaceState({
        ...view.history.state, recuedIntakeReplyQueue: { scope, hash: view.location.hash, position },
      }, '');
    } catch {
      // The anchor and queue still work when an embedded browser blocks History writes.
    }
  };
  const follow = (event: MouseEvent, link: HTMLAnchorElement, position: QueuePosition, remember = false): void => {
    if (!view || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (remember) replace(position);
    view.location.hash = link.hash;
    replace(position);
  };
  return { read, replace, follow };
};

export const bindIntakeReplyQueueReturn = (workspace: HTMLElement, link: HTMLAnchorElement, submissionId: string): void => {
  const history = queueHistory(workspace);
  const position = history.read();
  if (position?.request?.id === submissionId) {
    link.addEventListener('click', event => history.follow(event, link, position));
  }
};

type ListReplies = (input: ServerRpcRegistry['reception.intake_replies.list']['request']) =>
  Promise<ServerRpcRegistry['reception.intake_replies.list']['response']>;

export const mountIntakeReplyQueue = (host: HTMLElement, workspace: HTMLElement, list: ListReplies) => {
  const doc = host.ownerDocument;
  const scroller = workspace.closest<HTMLElement>('[data-recued-webclient-content]') ?? doc.scrollingElement;
  const history = queueHistory(workspace);
  const panel = doc.createElement('section');
  panel.setAttribute('data-intake-replies', '');
  panel.setAttribute('data-intake-reply-worklist', '');
  panel.innerHTML = `
    <header class="intake-reply-queue-header">
      <div class="intake-reply-queue-toolbar">
        <div class="intake-reply-queue-title">
          <h2 tabindex="-1">Replies due</h2><a href="#reception/endpoints">Manage intake forms</a>
        </div>
        <div class="intake-reply-queue-controls">
          <p data-reply-range></p>
          <nav aria-label="Replies due pages" hidden>
            ${button({ label: 'Previous page', action: 'intake-reply-previous' })}
            ${button({ label: 'Next page', action: 'intake-reply-next' })}
          </nav>
        </div>
      </div>
      <div class="intake-reply-queue-feedback">
        <p role="status"></p>
        <button class="rx-btn rx-btn-secondary rx-btn-xs" type="button" data-reply-retry hidden>Retry</button>
      </div>
      <div class="intake-reply-queue-columns" aria-hidden="true" hidden>
        <span>Intake form</span><span>Received</span><span>Deadline</span><span>Status</span><span></span>
      </div>
    </header>
    <div class="intake-reply-queue-content"></div>`;
  host.appendChild(panel);
  const header = panel.querySelector('header')!;
  const title = header.querySelector('h2')!;
  const range = header.querySelector<HTMLElement>('[data-reply-range]')!;
  const nav = header.querySelector('nav')!;
  const previous = nav.querySelector<HTMLButtonElement>('[data-action="intake-reply-previous"]')!;
  const next = nav.querySelector<HTMLButtonElement>('[data-action="intake-reply-next"]')!;
  const status = header.querySelector<HTMLElement>('[role="status"]')!;
  const retry = header.querySelector<HTMLButtonElement>('[data-reply-retry]')!;
  const columns = header.querySelector<HTMLElement>('.intake-reply-queue-columns')!;
  const content = panel.querySelector<HTMLElement>('.intake-reply-queue-content')!;
  let offset = 0;
  let nextOffset: number | undefined;
  let replies: readonly IntakeReplySummary[] = [];
  let disposed = false;
  let busy = false;
  let retryRead: (() => void) | undefined;

  const controls = (): void => {
    nav.hidden = offset === 0 && nextOffset === undefined;
    previous.disabled = busy || offset === 0;
    next.disabled = busy || nextOffset === undefined;
    content.setAttribute('aria-busy', String(busy));
  };
  const render = (): void => {
    range.textContent = replies.length ? `Requests ${offset + 1}–${offset + replies.length}` : '';
    columns.hidden = !replies.length;
    content.innerHTML = replies.length ? `<ul role="list" aria-label="Requests waiting for a reply" class="intake-reply-queue">
      ${replies.map((row, index) => {
        const received = timeLabel(row.received_at);
        return `<li${row.status === 'waiting' && row.overdue ? ' data-reply-overdue' : ''}>
          <strong>${e(row.form_name)}</strong>
          <span class="intake-reply-queue-date"><span>Received </span>${e(received)}</span>
          <span class="intake-reply-queue-date"><span>Due </span>${e(dateLabel(row.due_on))}<small>${e(row.time_zone)}</small></span>
          <span class="intake-reply-queue-status">${badge({ label: replyStatus(row), tone: 'neutral' })}</span>
          <a href="${e(intakeReplyHref(row.submission_id))}" class="rx-btn rx-btn-secondary rx-btn-xs intake-reply-queue-review"
            data-reply-index="${index}" aria-label="${e('Review request for ' + row.form_name + ', received ' + received)}">Review request</a>
        </li>`;
      }).join('')}</ul>` : `<p>${offset > 0 ? 'This page has no remaining replies.' : 'No accepted requests are waiting for a reply.'}</p>`;
  };
  const focusPage = (position?: QueuePosition): void => {
    const request = position?.request;
    if (position && request && replies.length) {
      let index = replies.findIndex(row => row.submission_id === request.id);
      if (index < 0) index = request.following.map(id => replies.findIndex(row => row.submission_id === id)).find(i => i >= 0) ?? -1;
      if (index < 0) index = offset < position.offset ? replies.length - 1 : Math.min(request.index, replies.length - 1);
      const target = content.querySelector<HTMLAnchorElement>(`[data-reply-index="${index}"]`)!;
      if (scroller) {
        scroller.scrollTop = position.scrollTop;
        const viewport = scroller.getBoundingClientRect();
        const top = Math.max(viewport.top, header.getBoundingClientRect().bottom);
        const bottom = Math.min(viewport.bottom, doc.documentElement.clientHeight);
        const bounds = target.getBoundingClientRect();
        if (bounds.top < top) scroller.scrollTop += bounds.top - top;
        else if (bounds.bottom > bottom) scroller.scrollTop += bounds.bottom - bottom;
      }
      target.focus({ preventScroll: true });
      return;
    }
    if (scroller) {
      scroller.scrollTop += panel.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    }
    title.focus({ preventScroll: true });
  };
  const load = async (requested: number, focus = false, position?: QueuePosition): Promise<void> => {
    if (disposed || busy) return;
    const trigger = doc.activeElement;
    const canFocus = () => doc.activeElement === trigger || doc.activeElement === doc.body;
    busy = true;
    retry.hidden = true;
    status.textContent = 'Loading replies…';
    controls();
    try {
      let pageOffset = requested;
      let result = await list({ offset: pageOffset });
      if (disposed) return;
      if (position && !result.replies.length && pageOffset > 0) {
        pageOffset = Math.max(0, pageOffset - INTAKE_REPLY_PAGE_SIZE);
        result = await list({ offset: pageOffset });
        if (disposed) return;
        if (!result.replies.length && pageOffset > 0) {
          pageOffset = 0;
          result = await list({ offset: 0 });
          if (disposed) return;
        }
      }
      offset = pageOffset;
      nextOffset = result.next_offset;
      replies = result.replies;
      render();
      status.textContent = '';
      controls();
      if (focus && canFocus()) focusPage(position);
      history.replace({ ...position, offset, scrollTop: scroller?.scrollTop ?? 0 });
    } catch (cause) {
      if (disposed) return;
      status.textContent = errorText(cause);
      retryRead = () => void load(requested, true, position);
      retry.hidden = false;
      if (focus && canFocus()) retry.focus();
    } finally {
      busy = false;
      if (!disposed) controls();
    }
  };
  previous.addEventListener('click', () => void load(Math.max(0, offset - INTAKE_REPLY_PAGE_SIZE), true));
  next.addEventListener('click', () => {
    if (nextOffset !== undefined) void load(nextOffset, true);
  });
  retry.addEventListener('click', () => retryRead?.());
  content.addEventListener('click', event => {
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('[data-reply-index]');
    if (!link) return;
    const index = Number(link.dataset.replyIndex);
    const reply = replies[index];
    if (!reply) return;
    history.follow(event, link, {
      offset, scrollTop: scroller?.scrollTop ?? 0,
      request: { id: reply.submission_id, index, following: replies.slice(index + 1).map(row => row.submission_id) },
    }, true);
  });
  const position = history.read();
  void load(position?.offset ?? 0, position !== undefined, position);
  return { hasInFlightWork: () => busy, dispose: () => { disposed = true; panel.remove(); } };
};

export const INTAKE_REPLY_QUEUE_STYLES = `
[data-intake-reply-worklist] { min-width: 0; overflow-wrap: anywhere; }
[data-intake-reply-worklist] [hidden] { display: none !important; }
.intake-reply-queue-header { padding: 6px 0; border-block-end: 1px solid var(--border); background: var(--surface); }
.intake-reply-queue-toolbar, .intake-reply-queue-title, .intake-reply-queue-controls,
.intake-reply-queue-controls nav, .intake-reply-queue-feedback {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px;
}
.intake-reply-queue-toolbar { justify-content: space-between; gap: 4px 18px; }
[data-intake-reply-worklist] .intake-reply-queue-title h2 { margin: 0; font-size: 1.25rem; }
.intake-reply-queue-title a { display: inline-flex; align-items: center; min-height: 44px; font-size: .88rem; }
.intake-reply-queue-header p { margin: 0; }
.intake-reply-queue-controls [data-reply-range] { color: var(--fg-muted); font-variant-numeric: tabular-nums; }
.intake-reply-queue-feedback:not(:has([role="status"]:empty)) {
  margin-block-start: 6px; padding: 4px 8px; border-inline-start: 2px solid var(--accent); background: var(--surface-sunk);
}
[data-intake-reply-worklist] :is(.intake-reply-queue-header button, .intake-reply-queue-review) { min-height: 44px; }
.intake-reply-queue-columns { display: none; }
.intake-reply-queue { display: grid; margin: 0; padding: 0; list-style: none; }
.intake-reply-queue li {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, max-content); align-items: center;
  gap: 4px 12px; padding: 8px 2px; border-block-end: 1px solid var(--border);
}
.intake-reply-queue li > strong, .intake-reply-queue-date { grid-column: 1 / -1; }
.intake-reply-queue-date { color: var(--fg-muted); font-size: .875rem; }
.intake-reply-queue-date small { display: block; font-size: .8rem; }
[data-intake-reply-worklist] .intake-reply-queue-review {
  justify-self: end; color: var(--fg); font-size: .8125rem; text-align: center; text-decoration: none;
}
.intake-reply-queue [data-reply-overdue] .rx-badge { color: var(--danger); background: var(--danger-weak); }
@media (min-width: 360px) {
  .intake-reply-queue li > strong { grid-column: 1; grid-row: 1; }
  .intake-reply-queue-date { grid-column: 1; font-size: .8125rem; }
  .intake-reply-queue-status { grid-column: 2; grid-row: 1; justify-self: end; }
  .intake-reply-queue-review { grid-column: 2; grid-row: 2 / 4; }
}
@media (min-height: 500px) {
  .intake-reply-queue-header { position: sticky; inset-block-start: 0; z-index: 1; }
}
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  [data-intake-reply-worklist] {
    max-width: none;
    --intake-reply-columns: minmax(0,1.25fr) minmax(0,1fr) minmax(0,1fr) minmax(7.75rem,.65fr) 8rem;
  }
  .intake-reply-queue-header { padding: 6px 0 0; }
  .intake-reply-queue-columns, .intake-reply-queue li {
    display: grid; grid-template-columns: var(--intake-reply-columns); align-items: center; gap: 14px; padding: 5px 8px;
  }
  .intake-reply-queue-columns {
    margin-block-start: 6px; background: var(--surface-sunk); color: var(--fg-muted); font-size: .85rem; font-weight: 600;
  }
  .intake-reply-queue li { padding-block: 3px; }
  .intake-reply-queue li > * { grid-column: auto; grid-row: auto; }
  .intake-reply-queue-date { font-size: .875rem; }
  .intake-reply-queue-status { justify-self: start; }
  .intake-reply-queue-date > span { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; white-space: nowrap; }
  [data-intake-reply-worklist] .intake-reply-queue-review { justify-self: stretch; justify-content: center; }
  [data-intake-reply-worklist] :is(.intake-reply-queue-header button, .intake-reply-queue-title a, .intake-reply-queue-review) { min-height: 36px; }
}
`;
