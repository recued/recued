import { e, renderActionIcon as icon } from '@recued/ui-shared';
import { OfflineCopyChangedError } from '../storage/offline-copy-store.js';
import type { OfflineCalendarStore } from './offline-calendar-store.js';
import { eventRows } from './offline-calendar-view.js';
import { OFFLINE_COPY_DIALOG_STYLES } from './offline-copy-dialog.js';
import { offlineCalendarHref, offlineFilesHref, type OfflineRow } from './offline-copy-view.js';
import { mountOfflineDetail } from './offline-detail.js';
import type { OfflineFileSaveOptions } from './offline-file-save.js';
import { fileRows } from './offline-files-view.js';
import { OFFLINE_LIBRARY_STYLES } from './offline-library-styles.js';

type Kind = 'files' | 'events';
interface ReadingPlace {
  query: string;
  anchor?: { id: string; next?: string; previous?: string; offset?: number; index: number };
  removed?: string;
}

// Only the current paired shell retains a reading place. Never retain copy bodies or blob URLs.
export type OfflineLibraryMemory = Partial<Record<Kind, ReadingPlace>>;
export interface OfflineLibraryOptions {
  root: HTMLElement;
  files: OfflineFileSaveOptions;
  calendar: OfflineCalendarStore;
  kind: Kind;
  id?: string;
  memory: OfflineLibraryMemory;
  onRemove: (href: string) => void;
}

// Number only rows whose visible details are identical, before any filtering.
const distinguish = (rows: OfflineRow[]) => {
  const groups = new Map<string, OfflineRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.title, row.meta, row.location, row.attachment, row.status]);
    const same = groups.get(key);
    if (same) same.push(row);
    else groups.set(key, [row]);
  }
  for (const same of groups.values()) {
    if (same.length > 1) same.forEach((row, index) => { row.distinction = `Copy ${index + 1} of ${same.length}`; });
  }
};

const renderRows = (rows: OfflineRow[], kind: Kind, selected?: string): string => {
  const href = kind === 'events' ? offlineCalendarHref : offlineFilesHref;
  const glyph = icon(kind === 'events' ? 'schedule' : 'note');
  const arrow = icon('chevron-right');
  return rows.map((row, index) => {
    const heading = row.group && row.group !== rows[index - 1]?.group
      ? `<h2 class="offline-group">${row.group}</h2>` : '';
    return `${heading}<a class="offline-row" href="${e(href(row.id))}" data-row="${index}"
        aria-label="${e(row.title)}" aria-describedby="offline-meta-${index}"${selected === row.id ? ' aria-current="page"' : ''}>
      <span class="offline-glyph">${glyph}</span>
      <span class="offline-info">
        <strong>${e(row.title)}</strong>
        <span class="offline-meta" id="offline-meta-${index}">
          ${row.status ? `<span class="offline-status" data-status-kind="${row.status.toLowerCase()}">${row.status}</span>` : ''}
          <span>${e(row.meta)}</span>
          ${row.location ? `<span>${e(row.location)}</span>` : ''}
          ${row.attachment ? `<span class="offline-attachment">${icon('attach')}${e(row.attachment)}</span>` : ''}
          ${row.distinction ? `<span>${e(row.distinction)}</span>` : ''}
        </span>
      </span>${arrow}
    </a>`;
  }).join('');
};

export const mountOfflineLibrary = (opts: OfflineLibraryOptions): { dispose(): void } => {
  const { root, files, calendar, kind, id, memory } = opts;
  const doc = root.ownerDocument;
  const browser = doc.defaultView!;
  const events = kind === 'events';
  const href = events ? offlineCalendarHref : offlineFilesHref;
  const place: ReadingPlace = memory[kind] ??= { query: '' };
  const panel = doc.createElement('section');
  panel.className = 'offline-copies';
  panel.setAttribute('aria-label', 'Saved offline');
  if (id !== undefined) panel.classList.add('offline-reading');
  panel.innerHTML = `<style>${OFFLINE_LIBRARY_STYLES}${OFFLINE_COPY_DIALOG_STYLES}</style>
    <header class="offline-heading">
      <div><h1>Saved offline</h1><p class="offline-network" role="status"></p></div>
      <a class="offline-source" href="${events ? '#data/calendar' : '#data/files'}">
        ${events ? 'Calendar' : 'Saved files'}${icon('external-link')}
      </a>
    </header>
    <div class="offline-tools">
      <nav aria-label="Offline library">
        <a href="${offlineFilesHref()}"${events ? '' : ' aria-current="page"'}>Files<span data-count="files"></span></a>
        <a href="${offlineCalendarHref()}"${events ? ' aria-current="page"' : ''}>Events<span data-count="events"></span></a>
      </nav>
      <div class="offline-search">${icon('search')}
        <input type="search" autocomplete="off" aria-label="Search offline ${kind}" placeholder="Search ${kind}" />
        <button type="button" aria-label="Clear search" hidden>${icon('close')}</button>
      </div>
    </div>
    <div class="offline-body">
      <div class="offline-index">
        <p class="offline-notice" role="status"></p>
        <div class="offline-items" role="region" aria-label="Saved ${kind} on this device"></div>
      </div>
      ${id === undefined ? '' : `<div class="offline-detail">
        <a class="offline-back" href="${href()}">${icon('chevron-left')}Back to ${kind}</a>
        <p class="offline-feedback" role="status"></p><article></article>
      </div>`}
    </div>`;
  root.replaceChildren(panel);
  const input = panel.querySelector('input')!;
  const clear = panel.querySelector<HTMLButtonElement>('.offline-search button')!;
  const list = panel.querySelector<HTMLElement>('.offline-items')!;
  const notice = panel.querySelector<HTMLElement>('.offline-notice')!;
  const network = panel.querySelector<HTMLElement>('.offline-network')!;
  const article = panel.querySelector('article');
  const feedback = panel.querySelector<HTMLElement>('.offline-feedback');
  const connection = () => {
    network.textContent = browser.navigator.onLine !== false ? 'On this device'
      : events ? 'Offline · Saved details' : 'Offline · Reconnect to update';
  };
  browser.addEventListener('online', connection);
  browser.addEventListener('offline', connection);
  connection();
  input.value = place.query;
  let rows: OfflineRow[] = [];
  let visible: OfflineRow[] = [];
  let disposed = false;
  let disposeDetail: (() => void) | undefined;

  const remember = (index: number, offset?: number) => {
    place.anchor = {
      id: visible[index].id, next: visible[index + 1]?.id, previous: visible[index - 1]?.id, index, offset,
    };
  };
  const renderList = (restore: boolean) => {
    const terms = place.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    visible = terms.length ? rows.filter(row => {
      const text = row.search.toLocaleLowerCase();
      return terms.every(term => text.includes(term));
    }) : rows;
    clear.hidden = !place.query;
    const message = terms.length ? `${visible.length} of ${rows.length} ${kind}` : '';
    notice.textContent = place.removed ? `Removed “${place.removed}” from this device.` : message;
    delete place.removed;
    if (visible.length) {
      list.innerHTML = renderRows(visible, kind, id);
    } else {
      const empty = events ? 'No events saved for offline use on this device.' : 'No files saved for offline use on this device.';
      const how = events ? 'Choose Save for offline in a calendar event.' : 'Choose Keep offline in a saved file’s details.';
      list.innerHTML = `<div class="offline-empty">${icon(terms.length ? 'search' : 'download')}
        <p>${terms.length ? `No matching ${kind}.` : empty}</p><span>${terms.length ? 'Try another search or clear the search field.' : how}</span></div>`;
    }
    list.scrollTop = 0;
    if (!restore) return;
    const anchor = place.anchor;
    const selected = id ?? anchor?.id;
    if (selected === undefined) return;
    let target = visible.findIndex(row => row.id === selected);
    if (target < 0 && id === undefined && anchor) {
      target = visible.findIndex(row => row.id === anchor.next);
      if (target < 0) target = visible.findIndex(row => row.id === anchor.previous);
      if (target < 0) target = Math.min(anchor.index, visible.length - 1);
    }
    const link = list.querySelector<HTMLAnchorElement>(`[data-row="${target}"]`);
    if (link) {
      // A deep link or history traversal can select a different item without a row click.
      if (anchor?.id !== selected) remember(target);
      const offset = place.anchor?.offset ?? (list.clientHeight - link.offsetHeight) / 2;
      const bounded = Math.max(0, Math.min(offset, list.clientHeight - link.offsetHeight));
      list.scrollTop += link.getBoundingClientRect().top - list.getBoundingClientRect().top - bounded;
    }
    if (!article) {
      if (link) remember(target, link.getBoundingClientRect().top - list.getBoundingClientRect().top);
      else delete place.anchor;
      (link ?? input).focus({ preventScroll: true });
    }
  };

  list.addEventListener('click', event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-row]');
    if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    remember(Number(link.dataset.row), link.getBoundingClientRect().top - list.getBoundingClientRect().top);
  });
  const search = () => {
    place.query = input.value;
    delete place.anchor;
    renderList(false);
  };
  input.addEventListener('input', search);
  clear.addEventListener('click', () => { input.value = ''; search(); input.focus(); });

  const retry = (target: HTMLElement, text: string) => {
    target.innerHTML = `<div class="offline-empty"><p role="alert">${e(text)}</p>
      <button class="data-button" type="button">Retry</button></div>`;
    target.querySelector('button')!.addEventListener('click', () => { void load(); }, { once: true });
  };
  const load = async (result?: string | OfflineCopyChangedError): Promise<void> => {
    disposeDetail?.();
    disposeDetail = undefined;
    input.disabled = true;
    clear.hidden = true;
    list.replaceChildren();
    article?.replaceChildren();
    if (feedback) feedback.textContent = '';
    notice.textContent = `Loading saved ${kind}…`;
    try {
      await files.verifyPair();
      if (disposed) return;
      // Keep the other collection out of memory, especially event descriptions.
      const [data, otherCount, copy] = await Promise.all([
        (events ? calendar.list().then(eventRows) : files.store.list().then(fileRows)).catch(() => undefined),
        (events ? files.store : calendar).count().catch(() => undefined),
        id === undefined ? undefined : (events ? calendar.read(id) : files.store.read(id)),
      ]);
      await files.verifyPair();
      if (disposed) return;
      panel.querySelector(`[data-count="${kind}"]`)!.textContent = data?.length.toLocaleString() ?? '';
      panel.querySelector(`[data-count="${events ? 'files' : 'events'}"]`)!.textContent = otherCount?.toLocaleString() ?? '';
      if (data) {
        rows = data;
        distinguish(rows);
        input.disabled = false;
        renderList(true);
      } else {
        notice.textContent = '';
        retry(list, `Could not open saved ${kind} on this device.`);
      }
      if (!article || !feedback) return;
      if (!copy || (!events && !copy.file)) {
        article.innerHTML = `<p tabindex="-1" role="status">This ${events ? 'event' : 'file'} has no offline copy in this workspace.</p>`;
        article.querySelector('p')!.focus();
        return;
      }
      if (result instanceof OfflineCopyChangedError) {
        article.innerHTML = `<p role="alert">${e(result.message)}</p><button class="data-button" type="button">Reopen copy</button>`;
        const reopen = article.querySelector('button')!;
        reopen.addEventListener('click', () => { void load(); }, { once: true });
        reopen.focus();
        return;
      }
      const distinction = data?.find(row => row.id === copy.id)?.distinction;
      disposeDetail = mountOfflineDetail(article, copy, opts, distinction, message => { void load(message); }, title => {
        place.removed = title;
        opts.onRemove(href());
      });
      feedback.textContent = result ?? '';
      const focus = result ? article.querySelector<HTMLElement>('[data-update]') : article.querySelector('h2');
      focus?.focus({ preventScroll: true });
    } catch (failure) {
      if (disposed) return;
      notice.textContent = '';
      list.replaceChildren();
      retry(article ?? list, failure instanceof OfflineCopyChangedError
        ? failure.message : 'Could not open the offline copies for this workspace.');
    }
  };
  void load();
  return {
    dispose() {
      disposed = true;
      browser.removeEventListener('online', connection);
      browser.removeEventListener('offline', connection);
      disposeDetail?.();
      panel.remove();
    },
  };
};
