import type {
  DeletedWorkCursor,
  DeletedWorkEntry,
  DeletedWorkKind,
  DeletedWorkListRequest,
  DeletedWorkPage,
  DeletedWorkRestoreRequest,
  DeletedWorkRestoreResult,
} from '@recued/contracts';
import { escapeHtml as e, formatClientDateTime } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface DeletedWorkCallers {
  list(args: DeletedWorkListRequest): Promise<DeletedWorkPage>;
  restore(args: DeletedWorkRestoreRequest): Promise<DeletedWorkRestoreResult>;
}

const CONTROL = 'data-deleted-work-control';
const itemKey = (item: DeletedWorkEntry): string => `${item.kind}:${item.id}`;
const restoreControl = (item: DeletedWorkEntry): string => `restore:${JSON.stringify([item.kind, item.id, item.deletion_id])}`;
const title = (item: DeletedWorkEntry): string => item.title?.trim() || `Untitled ${item.kind}`;

type RestoreOutcome = { state: 'restored' }
  | { state: 'failed'; message: string; refreshRequired: boolean };

export const renderDeleteWorkAction = (kind: DeletedWorkKind, busy: boolean): string => `
  <details class="data-delete-work-menu" data-${kind}-section="delete-work">
    <summary class="data-button" aria-label="More ${kind} actions" data-${kind}-focus="delete-work-menu">More</summary>
    <button type="button" class="data-button" data-action="delete-local-work" data-${kind}-focus="delete-work"
      ${busy ? 'aria-disabled="true"' : ''}>Delete ${kind}</button>
  </details>`;

export const createDeletedWorkSurface = (deps: {
  callers?: DeletedWorkCallers;
  active(): boolean;
  changed(): void;
}) => {
  let items: DeletedWorkEntry[] = [];
  let next: DeletedWorkCursor | null = null;
  let loaded = false;
  let pages = 0;
  let reading = false;
  let readError: string | undefined;
  let restoring: string | undefined;
  let revealOutcome: string | undefined;
  const outcomes = new Map<string, RestoreOutcome>();

  const isBusy = () => reading || restoring !== undefined;
  const paint = (reveal?: string) => {
    if (!deps.active()) return;
    revealOutcome = reveal;
    try { deps.changed(); }
    finally { revealOutcome = undefined; }
  };
  const read = async (before: DeletedWorkCursor | null, silent = false): Promise<void> => {
    if (!deps.callers || isBusy() || !deps.active()) return;
    reading = true;
    readError = undefined;
    if (!silent) paint();
    try {
      const page = await deps.callers.list(before ? { before } : {});
      if (before) {
        items = [...new Map([...items, ...page.items].map(item => [itemKey(item), item])).values()];
        const controls = new Set(items.map(restoreControl));
        for (const key of outcomes.keys()) if (!controls.has(key)) outcomes.delete(key);
      } else {
        items = page.items;
        outcomes.clear();
      }
      next = page.next;
      pages = before ? pages + 1 : 1;
      loaded = true;
    } catch (error) {
      readError = classifyRpcError(error).copy;
    } finally {
      reading = false;
      paint();
    }
  };
  const restore = async (item: DeletedWorkEntry): Promise<void> => {
    if (!deps.callers || isBusy() || !deps.active()) return;
    const key = restoreControl(item);
    restoring = key;
    outcomes.delete(key);
    paint();
    try {
      const { id, kind, deletion_id } = item;
      const result = await deps.callers.restore({ id, kind, deletion_id });
      if (result?.state !== 'restored' && result?.state !== 'already_restored') {
        throw new Error('Recued could not confirm the restore. Try again to check it.');
      }
      outcomes.set(key, { state: 'restored' });
    } catch (error) {
      const failure = classifyRpcError(error);
      outcomes.set(key, { state: 'failed', message: failure.copy, refreshRequired: failure.code === 'resource_changed' });
    } finally {
      restoring = undefined;
      paint(key);
    }
  };

  return {
    refresh: (silent = false) => read(null, silent),
    holdsList: () => isBusy() || pages > 1 || readError !== undefined || outcomes.size > 0,
    isRestoring: () => restoring !== undefined,
    captureFocus: (element: Element | null | undefined) => element?.getAttribute?.(CONTROL) ?? null,
    restoreFocus(root: HTMLElement, key: string): void {
      const controls = Array.from(root.querySelectorAll?.<HTMLElement>(`[${CONTROL}]`) ?? []);
      const matchingControl = controls.find(control => control.getAttribute(CONTROL) === key);
      const target = matchingControl ?? controls.find(control => control.getAttribute(CONTROL) === 'heading');
      target?.focus({ preventScroll: true });
      if (key === revealOutcome || (!matchingControl && key.startsWith('restore:'))) {
        target?.closest?.('li')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    },
    handleClick(event: Event): boolean {
      const control = (event.target as Element | null)?.closest?.<HTMLElement>(`button[${CONTROL}], a[${CONTROL}]`);
      const action = control?.getAttribute(CONTROL);
      if (!control || !action) return false;
      if (control.tagName === 'A' && restoring === undefined) return false;
      event.preventDefault();
      if (isBusy()) return true;
      control.focus({ preventScroll: true });
      const outcome = outcomes.get(action);
      if (action === 'refresh' || (outcome?.state === 'failed' && outcome.refreshRequired)) {
        void read(null);
      } else if (action === 'more' && next) {
        void read(next);
      } else {
        const entry = items.find(item => restoreControl(item) === action);
        if (entry) void restore(entry);
      }
      return true;
    },
    render(): string {
      const heading = `<h2 tabindex="-1" ${CONTROL}="heading">Recently deleted</h2>`;
      if (!deps.callers) return `<section class="data-deleted-work">${heading}<p>Recently deleted work is unavailable here.</p></section>`;
      const disabled = isBusy() ? ' aria-disabled="true"' : '';
      const rows = items.map(item => {
        const key = restoreControl(item);
        const outcome = outcomes.get(key);
        const restored = outcome?.state === 'restored';
        const failed = outcome?.state === 'failed';
        const command = failed ? outcome.refreshRequired ? 'Refresh list' : 'Retry restore' : 'Restore';
        const label = title(item);
        return `<li class="data-deleted-work-row">
          <div class="data-deleted-work-title"><strong>${e(label)}</strong>
            ${restored ? '<span class="data-deleted-work-restored" role="status">Restored</span>' : ''}</div>
          <div class="data-deleted-work-meta">
            <span>${item.kind === 'task' ? 'Task' : 'Note'}</span>
            <span>Deleted ${e(formatClientDateTime(item.deleted_at, { includeSeconds: false }))}</span>
          </div>
          ${restored
            ? `<a class="data-button data-deleted-work-action" ${CONTROL}="${e(key)}"${restoring === undefined ? '' : ' aria-disabled="true"'}
                href="${e(serializeShellRoute('data', item.kind, item.id))}">Open ${item.kind}</a>`
            : `<button type="button" class="data-button data-deleted-work-action" ${CONTROL}="${e(key)}"
                aria-label="${e(command)} ${e(label)}"${disabled}>${restoring === key ? 'Restoring…' : command}</button>`}
          ${failed ? `<p role="alert" class="data-error data-deleted-work-feedback">${e(outcome.message)}</p>` : ''}
        </li>`;
      });
      const hasDeletedItems = items.some(item => outcomes.get(restoreControl(item))?.state !== 'restored');
      return `<section class="data-deleted-work" aria-label="Recently deleted work">
        <header>${heading}
          <button type="button" class="data-button" ${CONTROL}="refresh"${disabled}>Refresh</button>
        </header>
        ${readError ? `<p role="alert" class="data-error">${e(readError)}</p>` : ''}
        ${reading && !loaded ? '<p role="status">Loading deleted work…</p>' : ''}
        ${rows.length ? `<ul role="list" aria-label="Recently deleted items">${rows.join('')}</ul>` : ''}
        ${!hasDeletedItems && loaded && !next && !readError ? '<p>There are no deleted notes or one-off tasks to restore.</p>' : ''}
        ${next ? `<button type="button" class="data-button" ${CONTROL}="more"${disabled}>${reading ? 'Loading…' : 'Load more'}</button>` : ''}
      </section>`;
    },
  };
};

export const DELETED_WORK_STYLES = `
.data-deleted-work { max-inline-size: 56rem; }
.data-deleted-work header {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem 1rem;
  padding-block: .375rem;
}
.data-deleted-work h2 { margin: 0; }
.data-deleted-work ul { list-style: none; margin: .375rem 0 .75rem; padding: 0; }
.data-deleted-work-row {
  display:grid; gap:.375rem; align-items:center; padding:.5rem .75rem;
  border-bottom:1px solid var(--border-subtle); overflow-wrap:anywhere;
}
.data-deleted-work-title { min-inline-size:0; display:flex; align-items:baseline; flex-wrap:wrap; gap:.25rem .625rem; }
.data-deleted-work-meta { display:flex; flex-wrap:wrap; gap:.25rem .625rem; color:var(--muted); font-size:.875rem; }
.data-deleted-work-action { justify-self:start; }
.data-deleted-work a.data-deleted-work-action {
  display:inline-flex; align-items:center; text-decoration:none;
}
.data-deleted-work-restored { color:var(--muted); font-size:.8125rem; }
.data-deleted-work-row .data-deleted-work-feedback { margin:0; font-size:.875rem; }
.data-delete-work-menu summary { cursor: pointer; }
.data-delete-work-menu button { display: block; margin-block-start: .25rem; }
@media (pointer: coarse) { .data-deleted-work :is(button, .data-deleted-work-action) { min-block-size:44px; } }
@media (min-width:1280px) and (min-height:520px) and (hover:hover) and (pointer:fine) {
  .data-deleted-work header {
    position:sticky; inset-block-start:0; z-index:2; background:var(--surface);
    border-bottom:1px solid var(--border); padding-block:.5rem;
  }
  .data-deleted-work-row {
    grid-template-columns:minmax(0,1fr) minmax(3.5rem,5rem) minmax(10rem,16rem) minmax(7rem,max-content);
    gap:.375rem .75rem; min-inline-size:0; padding-block:.375rem;
    scroll-margin-block-start:4.5rem;
  }
  .data-deleted-work-meta { display:contents; }
  .data-deleted-work-action { justify-self:end; scroll-margin-block-start:4.5rem; }
  .data-deleted-work-feedback { grid-column:1 / -1; }
}
`;
