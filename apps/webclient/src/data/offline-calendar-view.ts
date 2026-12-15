import { allDayEventDays } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import {
  mountOfflineFileContent, OFFLINE_COPY_VIEW_STYLES, offlineCalendarHref, offlineCopyTime, offlineFilesHref,
} from './offline-copy-view.js';
import { calendarDayLabel, calendarTimeLabel } from './calendar-event-actions.js';
import type { OfflineCalendarCopy, OfflineCalendarEvent, OfflineCalendarStore } from './offline-calendar-store.js';

const startLabel = (event: OfflineCalendarEvent): string => {
  if (event.is_all_day) {
    const days = allDayEventDays(event);
    const first = calendarDayLabel(days.first);
    return days.first === days.last ? first : `${first} – ${calendarDayLabel(days.last)}`;
  }
  return calendarTimeLabel(event.start_at, event.timezone);
};

const details = (copy: OfflineCalendarCopy): string => {
  const event = copy.event;
  return `<article class="offline-calendar-event">
    <h2>${e(event.summary || 'Untitled event')}</h2>
    <p>Saved on this device ${offlineCopyTime(copy.savedAt)}</p>
    <dl>
      <div><dt>${event.is_all_day ? 'All day' : 'Start'}</dt><dd>${e(startLabel(event))}</dd></div>
      ${event.is_all_day ? '' : `<div><dt>End</dt><dd>${e(calendarTimeLabel(event.end_at, event.timezone))}</dd></div>
        <div><dt>Time zone</dt><dd>${e(event.timezone || 'Unknown')}</dd></div>`}
      ${event.location ? `<div><dt>Location</dt><dd>${e(event.location)}</dd></div>` : ''}
      ${event.status !== 'confirmed' ? `<div><dt>Event status</dt><dd>${event.status === 'cancelled' ? 'Cancelled' : 'Tentative'}</dd></div>` : ''}
    </dl>
    ${event.description ? `<section aria-label="Event description"><h3>Description</h3><p class="offline-calendar-description">${e(event.description)}</p>
      ${event.description_truncated ? '<p>Saved description was shortened by the calendar.</p>' : ''}</section>` : ''}
    ${copy.file ? '<section data-offline-file-content aria-label="Saved file"></section>' : ''}
    <button type="button" class="data-button" data-offline-calendar-remove>Remove offline copy</button>
  </article>`;
};

export const mountOfflineCalendar = (opts: {
  root: HTMLElement;
  store: OfflineCalendarStore;
  id?: string;
  verifyPair: () => Promise<void>;
  onRemove: () => void;
}): { dispose(): void } => {
  const doc = opts.root.ownerDocument;
  const panel = doc.createElement('section');
  panel.setAttribute('data-offline-calendar', '');
  panel.className = 'offline-copies';
  panel.setAttribute('aria-label', 'Saved offline');
  panel.innerHTML = `<style>${OFFLINE_COPY_VIEW_STYLES}</style>
    <h1 tabindex="-1">Saved offline</h1>
    <nav aria-label="Offline calendar navigation"><a href="#data/calendar">Calendar</a>
      <a href="${offlineCalendarHref()}"${opts.id === undefined ? ' aria-current="page"' : ''}>All offline events</a>
      <a href="${offlineFilesHref()}">Offline files</a></nav>
    <div data-offline-calendar-content aria-busy="true"><p role="status">Loading saved events…</p></div>
    <p data-offline-calendar-error role="alert" hidden></p>`;
  const content = panel.querySelector<HTMLElement>('[data-offline-calendar-content]')!;
  const error = panel.querySelector<HTMLElement>('[data-offline-calendar-error]')!;
  opts.root.replaceChildren(panel);
  let disposed = false;
  let disposeFile: (() => void) | undefined;

  const load = async (): Promise<void> => {
    try {
      await opts.verifyPair();
      if (opts.id === undefined) {
        const copies = await opts.store.list();
        await opts.verifyPair();
        if (disposed) return;
        content.removeAttribute('aria-busy');
        content.innerHTML = copies.length === 0 ? '<p>No events saved for offline use on this device.</p>'
          : `<ul>${copies.map(({ id, event }) => `<li><a href="${e(offlineCalendarHref(id))}">${e(event.summary || 'Untitled event')}</a>
            <p>${e(startLabel(event))}</p></li>`).join('')}</ul>`;
        return;
      }
      const copy = await opts.store.read(opts.id);
      await opts.verifyPair();
      if (disposed) return;
      content.removeAttribute('aria-busy');
      if (!copy) {
        content.innerHTML = '<p>This event has no offline copy in this workspace.</p>';
        return;
      }
      content.innerHTML = details(copy);
      const fileHost = content.querySelector<HTMLElement>('[data-offline-file-content]');
      if (fileHost && copy.file) disposeFile = mountOfflineFileContent(fileHost, copy.file);
      const remove = content.querySelector<HTMLButtonElement>('[data-offline-calendar-remove]')!;
      remove.addEventListener('click', async () => {
        if (remove.disabled) return;
        remove.disabled = true;
        error.hidden = true;
        try {
          await opts.verifyPair();
          await opts.store.remove(copy);
          if (!disposed) opts.onRemove();
        } catch (failure) {
          if (disposed) return;
          error.textContent = failure instanceof Error ? failure.message : 'Could not remove the offline copy.';
          error.hidden = false;
          remove.disabled = false;
          remove.focus();
        }
      });
    } catch {
      if (disposed) return;
      content.removeAttribute('aria-busy');
      content.innerHTML = '<button type="button" class="data-button">Retry</button>';
      error.textContent = 'Could not open the offline copies for this workspace.';
      error.hidden = false;
      content.querySelector('button')!.addEventListener('click', () => {
        content.setAttribute('aria-busy', 'true');
        content.textContent = 'Loading saved events…';
        error.hidden = true;
        void load();
      }, { once: true });
    }
  };
  void load();
  return {
    dispose() {
      disposed = true;
      disposeFile?.();
      panel.remove();
    },
  };
};
