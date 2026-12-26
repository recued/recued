import {
  CALENDAR_BUSY_SHARE_MAX_SOURCES, calendarBusySourceKey, type CalendarBusyShareCreate, type CalendarBusyShareIssued,
  type CalendarBusyShareLifetime, type CalendarBusyShareLink, type CalendarBusySharePreview, type CalendarBusyShareSelection,
  type CalendarBusyShareState, type CalendarBusySourceOption,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { paintSecretLink, secretLink, secretToggleLabel, toggleSecretLink } from '../shell/secret-on-screen.js';

export const CALENDAR_BUSY_SHARE_ACTION = 'calendar-share-busy-times';

const BUSY_SHARE_STYLES = `
.calendar-busy-share .share-header { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.calendar-busy-share .share-header h2 { margin:0; }
.calendar-busy-share .share-tabs { display:flex; flex-wrap:wrap; gap:6px; padding:10px 0; border-bottom:1px solid var(--border); }
.calendar-busy-share .share-tabs button { border-color:transparent; }
.calendar-busy-share .share-tabs button[aria-selected="true"] {
  background:var(--accent-weak); color:var(--accent); font-weight:600;
}
.calendar-busy-share .file-picker-body { padding:12px 3px 4px; scroll-padding-block-start:12px; }
.calendar-busy-share :is(h3, p, ul, button) { margin:0; }
.calendar-busy-share h3 { font-size:1rem; }
.calendar-busy-share :is(button, input, select, [tabindex]):focus-visible {
  outline:2px solid var(--accent); outline-offset:2px;
}
.calendar-busy-share .share-create { display:grid; gap:12px; align-items:start; }
.calendar-busy-share :is(.share-sources, .share-preview, .share-link) {
  min-width:0; display:grid; gap:8px; padding:12px; border:1px solid var(--border); border-radius:10px;
}
.calendar-busy-share .share-sources { gap:12px; }
.calendar-busy-share fieldset { min-width:0; margin:0; padding:0; border:0; }
.calendar-busy-share legend { padding:0; margin-bottom:6px; font-weight:650; }
.calendar-busy-share .share-options { display:grid; gap:4px; }
.calendar-busy-share .share-options label { align-items:baseline; padding:3px 0; }
.calendar-busy-share .share-options input { flex:none; margin:0; accent-color:var(--accent); }
.calendar-busy-share .share-expiry, .calendar-busy-share .share-output label { display:grid; gap:4px; min-width:0; }
.calendar-busy-share .share-expiry select { max-width:16rem; }
.calendar-busy-share .share-muted { color:var(--fg-muted); }
.calendar-busy-share ul { padding:0; list-style:none; }
.calendar-busy-share .share-preview ul { border-top:1px solid var(--border); }
.calendar-busy-share .share-preview li { padding:7px 0; border-bottom:1px solid var(--border); }
.calendar-busy-share .share-preview li:last-child { border-bottom:0; padding-bottom:0; }
.calendar-busy-share .share-link-list { display:grid; gap:8px; }
.calendar-busy-share .share-link-header {
  display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 16px;
}
.calendar-busy-share .share-link-header > div:first-child { flex:1 1 14rem; min-width:0; }
.calendar-busy-share .share-link-actions { display:flex; flex-wrap:wrap; gap:6px; }
.calendar-busy-share :is(.share-output, .share-revoke) {
  display:grid; gap:8px; padding:10px; border-radius:8px; background:var(--surface-sunk);
}
.calendar-busy-share .share-output { grid-template-columns:minmax(0,1fr) auto; align-items:end; }
.calendar-busy-share .share-output input {
  box-sizing:border-box; width:100%; min-width:0; padding:8px; color:inherit; font:inherit;
  border:1px solid var(--border-strong); border-radius:6px; background:var(--surface);
}
.calendar-busy-share .share-output p { grid-column:1 / -1; }
.calendar-busy-share .share-footer {
  display:grid; gap:8px; flex:none; padding-top:10px; margin-top:8px; border-top:1px solid var(--border);
}
.calendar-busy-share .share-feedback { display:grid; gap:4px; min-width:0; overflow-wrap:anywhere; }
.calendar-busy-share .share-feedback:not(:has(> :not([hidden], :empty))) { display:none; }
.calendar-busy-share .share-feedback [role="status"]:empty { display:none; }
.calendar-busy-share .share-feedback p { margin:0; font-size:13px; }
.calendar-busy-share .share-feedback [role="alert"] { color:var(--danger); }
.calendar-busy-share .file-picker-actions { padding-top:0; align-items:center; }
.calendar-busy-share button.share-primary {
  color:var(--on-accent); border-color:var(--accent); background:var(--accent); font-weight:600;
}
.calendar-busy-share button.share-destructive { color:var(--danger); border-color:currentColor; font-weight:600; }
@media (max-width:370px) {
  .calendar-busy-share .share-output { grid-template-columns:minmax(0,1fr); justify-items:start; }
  .calendar-busy-share .share-output label { width:100%; }
}
@media (min-width:1200px) and (min-height:520px) and (hover:hover) and (pointer:fine) {
  dialog[data-chat-file-picker].calendar-busy-share { width:min(960px, 88vw); height:min(660px, 84dvh); max-height:84dvh; }
  .calendar-busy-share .share-create { grid-template-columns:minmax(0, 1fr) minmax(0, 1.16fr); gap:16px; }
  .calendar-busy-share .share-options { gap:2px; }
  .calendar-busy-share .share-options label { padding-block:2px; }
  .calendar-busy-share .share-preview li { padding-block:6px; }
  .calendar-busy-share .share-footer { grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:16px; }
  .calendar-busy-share .file-picker-actions { grid-column:2; }
}
`;

type ShareView = 'create' | 'links';

export interface CalendarBusyShareCallers {
  state(): Promise<CalendarBusyShareState>;
  preview(selection: CalendarBusyShareSelection): Promise<CalendarBusySharePreview>;
  create(input: CalendarBusyShareCreate): Promise<CalendarBusyShareIssued>;
  link(id: string): Promise<CalendarBusyShareIssued>;
  revoke(id: string): Promise<{ revoked: true }>;
}

export const createCalendarBusyShareDialog = (doc: Document, callers?: CalendarBusyShareCallers) => {
  let active: { current(): boolean; close(): void } | undefined;
  return {
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    open(timezone: string, current: () => boolean, restoreFocus: () => void) {
      if (!callers || active || !current()) return;
      const ui = createFilePickerDialog<never>(doc, 'Share busy times');
      const visit = { current, close: () => ui.close() };
      active = visit;
      const alive = () => ui.alive() && current();
      const text = <K extends keyof HTMLElementTagNameMap>(tag: K, value: string): HTMLElementTagNameMap[K] => {
        const node = doc.createElement(tag);
        node.textContent = value;
        return node;
      };
      const button = (label: string): HTMLButtonElement => {
        const node = text('button', label);
        node.type = 'button';
        return node;
      };

      ui.dialog.classList.add('calendar-busy-share');
      ui.dialog.append(text('style', BUSY_SHARE_STYLES));
      const header = doc.createElement('div');
      header.className = 'share-header';
      const refresh = button('Refresh');
      refresh.setAttribute('aria-label', 'Refresh calendars and links');
      header.append(ui.heading, refresh);
      const tabs = doc.createElement('div');
      tabs.className = 'share-tabs';
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', 'Share busy times');
      const createTab = button('Create link');
      const linksTab = button('Active links');
      createTab.autofocus = true;
      tabs.append(createTab, linksTab);
      ui.body.before(header, tabs);

      const notice = text('p', 'Anyone with this link can see four weeks of busy blocks, including times from private events.');
      notice.id = 'calendar-busy-share-notice';
      const status = text('p', '');
      status.setAttribute('role', 'status');
      const error = text('p', '');
      error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;
      const createPanel = doc.createElement('section');
      createPanel.className = 'share-create';
      const sourcesPanel = doc.createElement('div');
      sourcesPanel.className = 'share-sources';
      const calendars = doc.createElement('fieldset');
      const options = doc.createElement('div');
      options.className = 'share-options';
      calendars.append(text('legend', 'Calendars to share'), options);
      const expiry = doc.createElement('select');
      const expiryLabel = text('label', 'Link expires in');
      expiryLabel.className = 'share-expiry';
      expiryLabel.append(expiry);
      for (const [value, name] of [['day', '1 day'], ['week', '7 days'], ['month', '30 days']] as const) {
        const option = text('option', name); option.value = value; expiry.append(option);
      }
      expiry.value = 'week';

      const review = doc.createElement('section');
      review.className = 'share-preview';
      review.setAttribute('aria-label', 'Four-week preview');
      const reviewTitle = text('h3', 'Four-week preview');
      reviewTitle.tabIndex = -1;
      const reviewPrompt = text('p', 'Select calendars and preview the busy blocks your link will share.');
      reviewPrompt.className = 'share-muted';
      const range = text('p', '');
      range.className = 'share-muted';
      range.hidden = true;
      const blocks = doc.createElement('ul');
      blocks.setAttribute('role', 'list');
      blocks.hidden = true;
      review.append(reviewTitle, reviewPrompt, range, blocks);
      sourcesPanel.append(calendars, expiryLabel);
      createPanel.append(sourcesPanel, review);

      const issued = doc.createElement('div');
      issued.className = 'share-output';
      const url = doc.createElement('input');
      url.type = 'url'; url.readOnly = true;
      const urlLabel = text('label', 'Subscription link');
      urlLabel.append(url);
      const copy = button('Copy link');
      // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
      const showLink = button('Show the link');
      showLink.addEventListener('click', () => toggleSecretLink(url, showLink));
      const subscribeHint = text('p', 'Add this URL as a calendar subscription.');
      subscribeHint.className = 'share-muted';
      issued.append(urlLabel, copy, showLink, subscribeHint);

      const linksSection = doc.createElement('section');
      const linksList = doc.createElement('ul');
      linksList.className = 'share-link-list';
      linksList.setAttribute('role', 'list');
      linksList.setAttribute('aria-label', 'Active subscription links');
      const emptyLinks = text('p', 'No active links.');
      emptyLinks.className = 'share-muted';
      emptyLinks.tabIndex = -1;
      linksSection.append(emptyLinks, linksList);
      ui.body.append(createPanel, linksSection);

      const submit = button('Preview busy times');
      submit.className = 'share-primary';
      submit.setAttribute('aria-describedby', notice.id);
      ui.cancel.textContent = 'Close';
      ui.actions.append(submit);
      const footer = doc.createElement('div');
      footer.className = 'share-footer';
      const feedback = doc.createElement('div');
      feedback.className = 'share-feedback';
      feedback.append(notice, status, error);
      footer.append(feedback, ui.actions);
      ui.dialog.append(footer);

      let view: ShareView = 'create';
      const views = { create: { tab: createTab, panel: createPanel }, links: { tab: linksTab, panel: linksSection } };
      const scrollPositions = { create: 0, links: 0 };
      let busy = false;
      let loaded = false;
      let preview: CalendarBusySharePreview | undefined;
      let pending: CalendarBusyShareCreate | undefined;
      let shown: string | undefined;
      let links: CalendarBusyShareLink[] = [];
      let closeConfirmation: (() => void) | undefined;
      const selected = new Map<string, CalendarBusySourceOption>();
      const selections = new Map<string, { box: HTMLInputElement; available: boolean }>();

      const showView = (next: ShareView, startAtTop = false) => {
        if (view !== next) {
          scrollPositions[view] = ui.body.scrollTop;
          closeConfirmation?.();
          view = next;
        }
        for (const name of ['create', 'links'] as const) {
          const isActive = name === view;
          views[name].tab.setAttribute('aria-selected', String(isActive));
          views[name].tab.tabIndex = isActive ? 0 : -1;
          views[name].panel.hidden = !isActive;
        }
        notice.hidden = submit.hidden = view !== 'create';
        ui.body.scrollTop = startAtTop ? 0 : scrollPositions[view];
      };
      for (const name of ['create', 'links'] as const) {
        const { tab, panel } = views[name];
        const id = `calendar-busy-share-${name}`;
        tab.id = id + '-tab';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', id);
        panel.id = id;
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
        tab.onclick = () => {
          if (busy) return;
          if (view !== name) showView(name);
          tab.focus();
        };
        tab.onkeydown = event => {
          if (busy || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'create' : event.key === 'End' ? 'links' : name === 'create' ? 'links' : 'create';
          if (view !== next) showView(next);
          views[next].tab.focus();
        };
      }

      const controls = () => {
        refresh.disabled = busy;
        createTab.disabled = busy && view !== 'create';
        linksTab.disabled = busy && view !== 'links';
        expiry.disabled = busy || !loaded;
        submit.textContent = preview ? 'Create subscription link' : 'Preview busy times';
        submit.disabled = busy || !loaded || selected.size === 0
          || [...selected.keys()].some(key => !selections.get(key)?.available);
        for (const [key, row] of selections) {
          row.box.disabled = busy || (!selected.has(key) && (!row.available || selected.size >= CALENDAR_BUSY_SHARE_MAX_SOURCES));
        }
        for (const linkAction of linksList.querySelectorAll('button')) linkAction.disabled = busy;
      };
      const clearReview = () => {
        preview = undefined;
        pending = undefined;
        reviewPrompt.hidden = false;
        range.hidden = blocks.hidden = true;
        blocks.replaceChildren();
      };
      const clearShownLink = () => {
        shown = undefined;
        paintSecretLink(url, '');
        issued.remove();
      };
      // A new link starts hidden; an active link's own "Show link" is the owner asking to see it.
      const setShownLink = (result: CalendarBusyShareIssued, revealed = false) => {
        shown = result.link.link_id;
        paintSecretLink(url, result.share_url, revealed);
        showLink.textContent = secretToggleLabel(revealed, 'the link');
      };
      const perform = async (label: string, action: () => Promise<HTMLElement | undefined>, write?: 'create' | 'revoke') => {
        if (!alive() || busy) return;
        busy = true; ui.cancel.disabled = !!write; status.textContent = label;
        error.hidden = true; controls();
        let focus: HTMLElement | undefined;
        try { focus = await action(); }
        catch (cause) {
          if (alive()) {
            const failure = classifyRpcError(cause);
            if (write === 'create' && failure.code === 'resource_changed') clearReview();
            status.textContent = '';
            error.textContent = failure.code === 'unknown_method'
              ? 'Update your Recued server to share busy times.' : failure.copy;
            error.hidden = false; focus = error;
          }
        }
        finally {
          if (alive()) { busy = false; ui.cancel.disabled = false; controls(); focus?.focus(); }
        }
      };

      const dateTime = new Intl.DateTimeFormat(undefined, { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' });
      const date = new Intl.DateTimeFormat(undefined, { timeZone: timezone, dateStyle: 'medium' });
      const renderLinks = () => {
        closeConfirmation?.();
        if (shown && !links.some(link => link.link_id === shown)) clearShownLink();
        emptyLinks.hidden = !loaded || links.length > 0;
        linksList.replaceChildren();
        for (const link of links) {
          const row = doc.createElement('li');
          row.className = 'share-link';
          const header = doc.createElement('div');
          header.className = 'share-link-header';
          const calendarsLabel = link.source_labels.join(', ');
          const expires = dateTime.format(link.expires_at);
          const info = doc.createElement('div');
          const expiry = text('p', `Expires ${expires}`);
          expiry.className = 'share-muted';
          info.append(text('strong', calendarsLabel), expiry);
          const actions = doc.createElement('div');
          actions.className = 'share-link-actions';
          const show = button('Show link');
          const revoke = button('Revoke link…');
          actions.append(show, revoke);
          header.append(info, actions);
          const confirmation = doc.createElement('div');
          confirmation.className = 'share-revoke';
          confirmation.hidden = true;
          confirmation.setAttribute('role', 'group');
          confirmation.setAttribute('aria-label', 'Confirm revocation');
          const confirmationActions = doc.createElement('div');
          confirmationActions.className = 'share-link-actions';
          const cancel = button('Cancel revocation');
          const confirm = button('Revoke link');
          confirm.className = 'share-destructive';
          confirmationActions.append(cancel, confirm);
          confirmation.append(text('p', `Revoke the link for ${calendarsLabel} expiring ${expires}? Its subscriptions will stop updating.`),
            confirmationActions);
          row.append(header, confirmation);
          if (shown === link.link_id) row.insertBefore(issued, confirmation);
          linksList.append(row);

          show.onclick = () => void perform('Opening link…', async () => {
            const result = await callers.link(link.link_id);
            if (!alive()) return undefined;
            if (result.link.link_id !== link.link_id) throw new Error('Refresh calendars and links to confirm which link is active.');
            closeConfirmation?.();
            setShownLink(result, true); status.textContent = '';
            row.insertBefore(issued, confirmation);
            return url;
          });
          revoke.onclick = () => {
            closeConfirmation?.();
            revoke.hidden = true;
            confirmation.hidden = false;
            closeConfirmation = () => {
              revoke.hidden = false;
              confirmation.hidden = true;
              closeConfirmation = undefined;
            };
            cancel.focus();
          };
          cancel.onclick = () => { closeConfirmation?.(); revoke.focus(); };
          confirm.onclick = () => void perform('Revoking link…', async () => {
            await callers.revoke(link.link_id);
            if (!alive()) return undefined;
            const sibling = row.nextElementSibling ?? row.previousElementSibling;
            const next = sibling?.querySelector('button');
            links = links.filter(item => item.link_id !== link.link_id);
            if (shown === link.link_id) clearShownLink();
            closeConfirmation = undefined;
            row.remove();
            emptyLinks.hidden = links.length > 0;
            status.textContent = 'Link revoked.';
            return next ?? emptyLinks;
          }, 'revoke');
        }
      };

      const refreshState = (focusRefresh = false) => perform('Loading calendars and links…', async () => {
        const result = await callers.state();
        if (!alive()) return undefined;
        clearReview();
        const sources = new Map(result.sources.map(item => [calendarBusySourceKey(item.source), item]));
        for (const [key, item] of selected) if (!sources.has(key)) sources.set(key, { ...item, available: false });
        options.replaceChildren(); selections.clear();
        for (const [key, item] of sources) {
          const box = doc.createElement('input');
          box.type = 'checkbox'; box.checked = selected.has(key);
          const label = text('label', item.label + (item.available ? '' : ' (unavailable)'));
          label.prepend(box); options.append(label);
          selections.set(key, { box, available: item.available });
          box.onchange = () => {
            if (box.checked) selected.set(key, item);
            else selected.delete(key);
            clearReview(); error.hidden = true; status.textContent = ''; controls();
          };
        }
        loaded = true;
        links = result.links;
        renderLinks();
        status.textContent = result.sources.some(item => item.available) ? '' : 'No calendars are ready to share.';
        return focusRefresh ? refresh : undefined;
      });
      refresh.onclick = () => { void refreshState(true); };
      expiry.onchange = () => { pending = undefined; };
      copy.onclick = async () => {
        const linkId = shown;
        const stillShown = () => alive() && view === 'links' && shown === linkId;
        try {
          await doc.defaultView!.navigator.clipboard.writeText(secretLink(url));
          if (stillShown()) status.textContent = 'Link copied.';
        } catch {
          if (stillShown()) { url.focus(); url.select(); status.textContent = 'Select and copy the subscription URL.'; }
        }
      };

      submit.onclick = () => {
        const selection = { timezone, sources: [...selected.values()].map(item => item.source) };
        const reviewed = preview;
        if (!reviewed) {
          void perform('Checking busy times…', async () => {
            preview = await callers.preview(selection);
            if (!alive()) return undefined;
            const { window, intervals } = preview;
            range.textContent = date.formatRange(window.start_at, window.end_at - 1) + ' · ' + timezone
              + (intervals.length ? '' : ' · No busy blocks');
            blocks.replaceChildren(...intervals.map(interval => text('li', dateTime.formatRange(interval.start_at, interval.end_at))));
            reviewPrompt.hidden = true;
            range.hidden = false;
            blocks.hidden = intervals.length === 0;
            status.textContent = '';
            review.scrollIntoView({ block: 'start', inline: 'nearest' });
            return reviewTitle;
          });
        } else {
          pending ??= { ...selection, revision: reviewed.revision, lifetime: expiry.value as CalendarBusyShareLifetime, request_id: crypto.randomUUID() };
          const request = pending;
          void perform('Creating link…', async () => {
            const result = await callers.create(request);
            if (!alive()) return undefined;
            links = [result.link, ...links.filter(link => link.link_id !== result.link.link_id)];
            clearReview();
            setShownLink(result);
            renderLinks();
            showView('links', true);
            status.textContent = 'Subscription link created.';
            return url;
          }, 'create');
        }
      };
      showView('create');
      ui.show();
      renderLinks(); void refreshState();
      void ui.result.then(() => {
        if (active === visit) active = undefined;
        if (current()) restoreFocus();
      });
    },
  };
};
