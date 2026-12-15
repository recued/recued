import { SESSION_SIGNUP_PAGE_MAX_DATES, type SaveSessionSignupPage, type SessionSignup,
  type SessionSignupDetails, type SessionSignupPage, type SessionSignupPageSummary } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { SessionSignupConn } from './session-signup-panel.js';

export const formatSessionSignupTime = (event: Pick<SessionSignupDetails, 'start_at' | 'end_at' | 'timezone'>) =>
  `${new Intl.DateTimeFormat(undefined, { timeZone: event.timezone, dateStyle: 'medium', timeStyle: 'short' })
    .formatRange(event.start_at, event.end_at)} · ${event.timezone}`;

const canJoin = (date: SessionSignup) => date.status === 'open' || date.status === 'full';
const dateOrder = (a: SessionSignup, b: SessionSignup) => a.start_at - b.start_at || a.signup_id.localeCompare(b.signup_id);
const dateDetails = (date: SessionSignup) => `<strong>${e(date.title)}</strong><br>${e(formatSessionSignupTime(date))}`;
const styles = `
  .session-signup-pages > h3 { margin-block:0 12px; }
  .session-signup-pages input[name=title], .session-signup-pages input[name=share-url] {
    display:block; width:100%; box-sizing:border-box; padding:8px; margin-block:5px 10px;
    border:1px solid var(--border); border-radius:6px; font:inherit; color:inherit; background:var(--surface);
  }
  .session-signup-pages ul { list-style:none; padding:0; margin:8px 0; }
  .session-signup-pages li { padding:8px 0; border-bottom:1px solid var(--border); }
  .session-signup-pages li label { align-items:flex-start; padding:4px; }
  .session-signup-pages li button { text-align:left; }
`;

export const openSessionSignupPages = (doc: Document, conn: SessionSignupConn, lifetime: AbortSignal) => {
  const ui = createFilePickerDialog<void>(doc, 'Shared sign-up pages', lifetime);
  ui.body.classList.add('session-signup-pages');
  const style = doc.createElement('style');
  style.textContent = styles;
  ui.body.before(style);
  let screen: 'list' | 'editor' | 'review' | 'detail' | 'unpublish' = 'list';
  let working: 'read' | 'write' | null = null;
  let error = '', status = '', title = '', dirty = false;
  let pages: SessionSignupPageSummary[] | undefined;
  let pagesCursor: string | null = null;
  let page: SessionSignupPage | undefined;
  let datesCursor: string | null = null;
  let review: SaveSessionSignupPage | undefined;
  const choices = new Map<string, SessionSignup>();
  const selected = new Set<string>();
  const primary = doc.createElement('button');
  primary.type = 'button';

  const button = (action: string, label: string, id?: string) =>
    `<button type="button" data-page-action="${action}"${id ? ` data-page-id="${e(id)}"` : ''}${working ? ' disabled' : ''}>${e(label)}</button>`;

  const listView = () => `
    ${pages?.length ? `<ul aria-label="Published sign-up pages">${pages.map(item =>
      `<li>${button('open', item.title, item.page_id)} <span>${item.date_count} ${item.date_count === 1 ? 'date' : 'dates'}</span></li>`).join('')}</ul>`
      : pages ? '<p>No shared sign-up pages yet.</p>' : ''}
    ${pagesCursor ? button('more-pages', 'More pages') : ''}
    ${error ? button('reload-pages', 'Reload pages') : ''}`;

  const editorView = () => `
    <h3 tabindex="-1">${page ? 'Edit sign-up page' : 'New sign-up page'}</h3>
    <label for="reception-signup-page-title">Public title</label>
    <input id="reception-signup-page-title" name="title" maxlength="160" value="${e(title)}"${working ? ' disabled' : ''}>
    ${choices.size ? `<ul aria-label="Choose sessions">${[...choices.values()].sort(dateOrder).map(date => `
      <li><label><input type="checkbox" name="date" value="${e(date.signup_id)}"${selected.has(date.signup_id) ? ' checked' : ''}${working ? ' disabled' : ''}>
        <span>${dateDetails(date)}</span></label></li>`).join('')}</ul>`
      : !working ? '<p>Publish an upcoming session sign-up to add it here.</p>' : ''}
    ${datesCursor ? button('more-dates', 'More dates') : ''}
    ${error ? button('refresh-dates', 'Reload dates') : ''}
    <p data-page-selection role="status"></p>
    ${button('back', page ? 'Back to page' : 'Back to pages')}`;

  const reviewView = () => `
    <h3 tabindex="-1">Review sign-up page</h3>
    <p><strong>${e(review?.title ?? '')}</strong></p>
    <ul aria-label="Dates guests will see">${[...choices.values()].filter(date => selected.has(date.signup_id)).sort(dateOrder).map(date =>
      `<li>${dateDetails(date)}</li>`).join('')}</ul>
    ${button('edit-review', 'Back to dates')}`;

  const detailView = (item: SessionSignupPage) => `
    <h3 tabindex="-1">${e(item.title)}</h3>
    ${item.share_url ? `
      <label for="reception-signup-page-url">Share link</label>
      <input id="reception-signup-page-url" name="share-url" readonly value="${e(item.share_url)}">
      <a href="${e(item.share_url)}" target="_blank" rel="noopener noreferrer">Open guest page</a>`
      : '<p>Set a public address for Reception to share this page.</p>'}
    <ul aria-label="Published dates">${item.signups.map(date =>
      `<li>${dateDetails(date)}${canJoin(date) ? '' : '<br>Registration unavailable'}</li>`).join('')}</ul>
    ${button('edit', 'Edit dates')}
    ${button('unpublish', 'Unpublish page')}
    ${button('back', 'Back to pages')}`;

  const syncSelection = () => {
    const counter = ui.body.querySelector('[data-page-selection]');
    if (!counter) return;
    counter.textContent = `${selected.size} of ${SESSION_SIGNUP_PAGE_MAX_DATES} dates selected.`;
    for (const field of ui.body.querySelectorAll<HTMLInputElement>('input[name=date]')) {
      field.disabled = !!working || !field.checked && selected.size >= SESSION_SIGNUP_PAGE_MAX_DATES;
    }
    primary.disabled = !!working || !title.trim() || selected.size === 0;
  };
  const draw = (focus?: string) => {
    if (!ui.alive()) return;
    const notice = error ? `<p role="alert" tabindex="-1">${e(error)}</p>`
      : status || working ? `<p role="status">${e(working === 'write' ? 'Saving…' : working === 'read' ? 'Loading…' : status)}</p>` : '';
    const content = screen === 'list' ? listView() : screen === 'editor' ? editorView()
      : screen === 'review' ? reviewView() : screen === 'detail' && page ? detailView(page)
        : `<h3 tabindex="-1">Unpublish this sign-up page?</h3>
           <p>This disables the link guests use to see these dates.</p>
           ${button('back', 'Keep page')}`;
    ui.body.innerHTML = notice + content;
    const label = screen === 'list' ? 'New sign-up page' : screen === 'editor' ? 'Review dates'
      : screen === 'review' ? page ? 'Update page' : 'Publish page'
        : screen === 'unpublish' ? 'Unpublish now' : 'Copy link';
    primary.textContent = label;
    primary.hidden = screen === 'detail' && !page?.share_url;
    primary.disabled = !!working || screen === 'list' && !pages;
    ui.cancel.textContent = screen === 'list' || screen === 'detail' ? 'Close' : 'Cancel';
    ui.cancel.disabled = working === 'write';
    syncSelection();
    if (focus) (ui.body.querySelector<HTMLElement>(focus) ?? primary).focus();
  };
  const run = async (kind: 'read' | 'write', work: () => Promise<void>, focus: string) => {
    if (!ui.alive() || working) return;
    working = kind; error = ''; status = ''; draw();
    try {
      await work();
    } catch (cause) {
      error = humanizeRpcError(cause);
    } finally {
      working = null;
      draw(error ? '[role=alert]' : focus);
    }
  };

  const list = (append = false) => run('read', async () => {
    const result = await conn('reception.session_signup.pages', { action: 'list', ...(append && pagesCursor ? { cursor: pagesCursor } : {}) });
    if (result.kind !== 'list') throw new Error('Could not read the sign-up pages.');
    pages = append ? [...new Map([...(pages ?? []), ...result.pages].map(item => [item.page_id, item])).values()] : result.pages;
    pagesCursor = result.next_cursor;
  }, append ? '[data-page-action="more-pages"]' : '[data-page-action="reload-pages"]');

  const loadDates = (append = false) => run('read', async () => {
    const result = await conn('reception.session_signup.list', append && datesCursor ? { cursor: datesCursor } : undefined);
    if (!append) for (const id of choices.keys()) if (!selected.has(id)) choices.delete(id);
    for (const date of result.signups) {
      if (canJoin(date)) choices.set(date.signup_id, date);
      else { choices.delete(date.signup_id); selected.delete(date.signup_id); }
    }
    datesCursor = result.next_cursor;
  }, append ? '[data-page-action="more-dates"]' : '[name="title"]');

  const edit = () => {
    screen = 'editor'; title = page?.title ?? ''; dirty = false; review = undefined; datesCursor = null;
    choices.clear(); selected.clear();
    for (const date of page?.signups ?? []) if (canJoin(date)) {
      choices.set(date.signup_id, date); selected.add(date.signup_id);
    }
    void loadDates();
  };

  const showPage = (result: { page: SessionSignupPage }) => {
    page = result.page;
    pages = [page, ...(pages ?? []).filter(item => item.page_id !== page?.page_id)];
    dirty = false; screen = 'detail'; review = undefined;
  };

  ui.body.addEventListener('input', event => {
    const field = event.target as HTMLInputElement;
    if (screen !== 'editor' || working) return;
    if (field.name === 'title') title = field.value;
    else if (field.name === 'date') {
      if (field.checked) selected.add(field.value); else selected.delete(field.value);
    } else return;
    dirty = true; syncSelection();
  });

  ui.body.addEventListener('click', event => {
    const control = (event.target as Element).closest<HTMLElement>('[data-page-action]');
    if (!control || working) return;
    switch (control.dataset.pageAction) {
      case 'open': {
        const id = control.dataset.pageId;
        if (id) void run('read', async () => {
          const result = await conn('reception.session_signup.pages', { action: 'get', page_id: id });
          if (result.kind !== 'page') throw new Error('Could not read the sign-up page.');
          showPage(result);
        }, 'h3');
        break;
      }
      case 'reload-pages': void list(); break;
      case 'more-pages': void list(true); break;
      case 'edit': edit(); break;
      case 'refresh-dates': void loadDates(); break;
      case 'more-dates': void loadDates(true); break;
      case 'edit-review': screen = 'editor'; draw(error ? '[data-page-action="refresh-dates"]' : '[name="title"]'); break;
      case 'unpublish': screen = 'unpublish'; status = ''; draw('h3'); break;
      case 'back':
        screen = screen !== 'detail' && page ? 'detail' : 'list';
        dirty = false; error = ''; status = ''; draw('h3'); break;
    }
  });

  primary.addEventListener('click', () => {
    if (working || primary.disabled) return;
    if (screen === 'list') { page = undefined; edit(); return; }
    if (screen === 'editor') {
      if (!title.trim() || selected.size === 0) return;
      review = { action: 'save', request_id: doc.defaultView!.crypto.randomUUID(), title: title.trim(),
        signup_ids: [...selected], ...(page ? { previous: { page_id: page.page_id, revision: page.revision } } : {}) };
      screen = 'review'; error = ''; status = ''; draw('h3');
      return;
    }
    if (screen === 'review' && review) {
      const input = review;
      void run('write', async () => {
        const result = await conn('reception.session_signup.pages', input);
        if (result.kind !== 'page') throw new Error('Could not save the sign-up page.');
        showPage(result);
        status = input.previous ? 'Sign-up page updated.' : 'Sign-up page published.';
      }, 'h3');
      return;
    }
    if (screen === 'unpublish' && page) {
      const { page_id, revision } = page;
      void run('write', async () => {
        const result = await conn('reception.session_signup.pages', { action: 'unpublish', page_id, revision });
        if (result.kind !== 'unpublished') throw new Error('Could not unpublish the sign-up page.');
        pages = pages?.filter(item => item.page_id !== page_id);
        screen = 'list'; page = undefined; status = 'Sign-up page unpublished.';
      }, '[data-page-action="open"]');
      return;
    }
    const link = page?.share_url;
    if (screen === 'detail' && link) void (async () => {
      const focusOwner = doc.activeElement;
      let copy = true;
      try { await doc.defaultView!.navigator.clipboard.writeText(link); } catch { copy = false; }
      if (!ui.alive() || screen !== 'detail' || page?.share_url !== link || working || doc.activeElement !== focusOwner) return;
      status = copy ? 'Link copied.' : 'Select and copy the link.';
      draw(copy ? undefined : '[name="share-url"]');
      if (!copy) ui.body.querySelector<HTMLInputElement>('[name="share-url"]')?.select();
    })();
  });

  ui.show();
  ui.actions.append(primary);
  void list();
  return { closed: ui.result, hasInFlightWork: () => working === 'write', hasUnsavedChanges: () => dirty };
};
