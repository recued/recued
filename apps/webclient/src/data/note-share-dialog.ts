import type {
  FileDownloadLinkLifetime, NoteFilesAddress, NoteShareCreated, NoteShareCreateRequest, NoteShareLink,
  NoteShareReview, NoteShareRevokeRequest,
} from '@recued/contracts';
import { FILE_DOWNLOAD_SET_MAX_FILES } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface NoteShareCallers {
  review(input: NoteFilesAddress): Promise<NoteShareReview>;
  create(input: NoteShareCreateRequest): Promise<NoteShareCreated>;
  revoke(input: NoteShareRevokeRequest): Promise<{ revoked: true }>;
}

const dateTime = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const createNoteShareDialog = (doc: Document, callers?: NoteShareCallers) => {
  let active: { current(): boolean; close(): void; writing(): boolean } | undefined;
  return {
    pending: () => active?.writing() === true,
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    open(address: NoteFilesAddress, current: () => boolean, restoreFocus: () => void) {
      if (!callers || active || !current()) return;
      const ui = createFilePickerDialog<never>(doc, 'Share a copy');
      ui.body.innerHTML = `
        <section data-shared-copy hidden>
          <label>Share link <input type="url" readonly></label>
          <button type="button" data-copy>Copy link</button>
        </section>
        <section data-preview hidden aria-label="Guest preview">
          <h3 data-title></h3>
          <div data-text style="white-space:pre-wrap;overflow-wrap:anywhere"></div>
          <fieldset data-files hidden>
            <legend>Include attachments</legend>
            <div class="file-options"></div>
          </fieldset>
          <label>Link expires in <select name="lifetime">
            <option value="hour">1 hour</option><option value="day" selected>1 day</option>
            <option value="week">7 days</option><option value="month">30 days</option>
          </select></label>
          <p>Anyone with the link can read this copy and download the selected files.</p>
        </section>
        <section data-existing hidden aria-label="Active shared copies">
          <h3 tabindex="-1">Active shared copies</h3>
          <ul></ul>
        </section>`;
      const preview = ui.body.querySelector<HTMLElement>('[data-preview]')!;
      const title = ui.body.querySelector<HTMLElement>('[data-title]')!;
      const body = ui.body.querySelector<HTMLElement>('[data-text]')!;
      const files = ui.body.querySelector<HTMLFieldSetElement>('[data-files]')!;
      const choices = files.querySelector('div')!;
      const expiry = ui.body.querySelector('select')!;
      const existing = ui.body.querySelector<HTMLElement>('[data-existing]')!;
      const activeLinks = existing.querySelector('ul')!;
      const shared = ui.body.querySelector<HTMLElement>('[data-shared-copy]')!;
      const url = shared.querySelector('input')!;
      const copy = shared.querySelector('button')!;
      url.style.cssText = 'min-width:0;flex:1;font:inherit';
      const status = doc.createElement('p');
      status.setAttribute('role', 'status');
      status.style.cssText = 'flex-basis:100%;margin:0';
      const error = doc.createElement('p');
      error.setAttribute('role', 'alert');
      error.tabIndex = -1;
      error.style.cssText = 'flex-basis:100%;margin:0;color:var(--danger,#a12626)';
      const retry = doc.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry preview';
      const create = doc.createElement('button');
      create.type = 'button';
      ui.actions.append(status, error, retry, create);

      let view: NoteShareReview | undefined;
      let pending: NoteShareCreateRequest | undefined;
      let created: NoteShareCreated | undefined;
      let busy: 'review' | 'write' | undefined;
      const owner = { current, writing: () => busy === 'write', close: () => ui.close() };
      const live = () => ui.alive() && current();
      const report = (message = '') => { status.textContent = message; status.hidden = !message; };
      const fail = (message = '') => {
        error.textContent = message;
        error.hidden = !message;
        if (message) error.focus();
      };
      const paint = () => {
        retry.hidden = !!view || !!busy;
        create.disabled = !!busy || !view;
        create.textContent = busy === 'write' ? 'Working…' : pending ? 'Retry create link' : 'Create link';
        ui.cancel.disabled = busy === 'write';
        ui.cancel.textContent = created ? 'Close' : 'Cancel';
        files.disabled = expiry.disabled = !!busy || !!pending;
        copy.disabled = !!busy;
        for (const button of activeLinks.querySelectorAll('button')) button.disabled = !!busy;
      };
      const renderLinks = (links: NoteShareLink[]) => {
        existing.hidden = !links.length;
        activeLinks.replaceChildren(...links.map(link => {
          const item = doc.createElement('li');
          const label = doc.createElement('p');
          label.textContent = `${link.title} · Shared ${dateTime(link.created_at)} · Expires ${dateTime(link.expires_at)}`;
          const revoke = doc.createElement('button');
          revoke.type = 'button';
          revoke.textContent = 'Revoke link';
          revoke.addEventListener('click', () => { void revokeLink(link); });
          item.append(label, revoke);
          return item;
        }));
      };
      const load = async (notice = '') => {
        if (!live() || busy) return;
        busy = 'review';
        view = undefined;
        preview.hidden = true;
        report('Loading preview…');
        fail();
        paint();
        try {
          const reviewed = await callers.review(address);
          if (!live()) return;
          view = reviewed;
          title.textContent = view.title;
          body.textContent = view.body;
          choices.replaceChildren(...view.attachments.map(attachment => {
            const label = doc.createElement('label');
            const checkbox = doc.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = attachment.link_id;
            checkbox.disabled = !attachment.available;
            label.append(checkbox, attachment.filename,
              attachment.available ? attachment.version_saved_at === undefined ? '' : ` · Saved ${dateTime(attachment.version_saved_at)}` : ' · Unavailable');
            return label;
          }));
          files.hidden = !view.attachments.length;
          preview.hidden = false;
          renderLinks(view.active_links);
          report(notice);
        } catch (cause) {
          if (live()) { report(); fail(classifyRpcError(cause).copy); }
        } finally {
          busy = undefined;
          if (live()) paint();
        }
      };
      const revokeLink = async (link: NoteShareLink) => {
        if (busy || !view || !live()) return;
        busy = 'write';
        fail(); report();
        paint();
        try {
          await callers.revoke({ ...address, link_id: link.link_id });
          if (!live() || !view) return;
          view.active_links = view.active_links.filter(entry => entry.link_id !== link.link_id);
          renderLinks(view.active_links);
          if (created?.link.link_id === link.link_id) {
            created = undefined;
            shared.hidden = true;
            url.value = '';
          }
          report('Link revoked.');
        } catch (cause) {
          if (live()) fail(classifyRpcError(cause).copy);
        } finally {
          busy = undefined;
          if (live()) {
            paint();
            if (error.hidden) (existing.hidden ? create : existing.querySelector('h3'))?.focus();
          }
        }
      };
      const publish = async () => {
        if (busy || !view || !live()) return;
        const attachment_ids = [...choices.querySelectorAll<HTMLInputElement>('input:checked')].map(input => input.value);
        if (attachment_ids.length > FILE_DOWNLOAD_SET_MAX_FILES) {
          fail(`Choose up to ${FILE_DOWNLOAD_SET_MAX_FILES} attachments.`);
          return;
        }
        pending ??= { ...address, request_id: globalThis.crypto.randomUUID(), expected_revision: view.revision,
          attachment_ids, lifetime: expiry.value as FileDownloadLinkLifetime };
        busy = 'write';
        fail(); report();
        paint();
        let notice = '';
        try {
          const result = await callers.create(pending);
          if (!live() || !view) return;
          created = result;
          pending = undefined;
          url.value = created.share_url;
          shared.hidden = false;
          view.active_links = [created.link, ...view.active_links.filter(link => link.link_id !== created?.link.link_id)];
          renderLinks(view.active_links);
          report('Link created.');
          url.focus();
          url.select();
        } catch (cause) {
          if (!live()) return;
          const failure = classifyRpcError(cause);
          if (failure.code === 'resource_changed') { pending = undefined; notice = failure.copy; }
          else {
            if (failure.code === 'bad_request' || failure.code === 'not_configured' || failure.code === 'not_found')
              pending = undefined;
            fail(pending ? `${failure.copy} Retry to check whether the link was created.` : failure.copy);
          }
        } finally {
          busy = undefined;
          if (live()) paint();
        }
        if (notice) await load(notice);
      };
      copy.addEventListener('click', () => {
        if (!created || busy) return;
        void (async () => {
          try {
            await doc.defaultView!.navigator.clipboard.writeText(url.value);
            if (live()) report('Link copied.');
          } catch {
            if (live()) { url.focus(); url.select(); report('Select and copy the link.'); }
          }
        })();
      });
      retry.addEventListener('click', () => { void load(); });
      create.addEventListener('click', () => { void publish(); });
      active = owner;
      void ui.result.then(() => {
        if (active !== owner) return;
        active = undefined;
        if (current()) restoreFocus();
      });
      ui.show();
      void load();
    },
  };
};
