import type {
  FileDownloadLinkLifetime, NoteFilesAddress, NoteShareCreated, NoteShareCreateRequest, NoteShareLink,
  NoteShareReview, NoteShareReviewRequest, NoteShareRevokeRequest,
} from '@recued/contracts';
import { FILE_DOWNLOAD_SET_MAX_FILES } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { paintSecretLink, secretLink, secretToggleLabel, toggleSecretLink } from '../shell/secret-on-screen.js';
import { renderNoteShareComparison } from './note-share-comparison.js';
import { createSharedVersionReview, type SharedVersionReviewCallers } from './shared-version-review.js';

export interface NoteShareCallers {
  compare?: SharedVersionReviewCallers;
  review(input: NoteShareReviewRequest): Promise<NoteShareReview>;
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
    open(address: NoteFilesAddress, current: () => boolean, restoreFocus: () => void,
      inspect?: { linkId: string; onChange(): void }) {
      if (!callers || active || !current()) return;
      const ui = createFilePickerDialog<never>(doc, 'Share a copy');
      const fileReview = createSharedVersionReview(doc, callers.compare);
      ui.signal.addEventListener('abort', fileReview.dispose, { once: true });
      ui.body.innerHTML = `
        <section data-comparison hidden aria-label="Shared copy comparison"></section>
        <section data-shared-copy hidden>
          <label>Share link <input type="url" readonly></label>
          <button type="button" data-copy>Copy link</button>
          <button type="button" data-show-link>Show the link</button>
        </section>
        <section data-preview hidden aria-label="Guest preview">
          <p data-new-copy hidden>Review the saved note and choose files to include. The previous link stays active until revoked or expired.</p>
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
      const comparison = ui.body.querySelector<HTMLElement>('[data-comparison]')!;
      const instructions = preview.querySelector<HTMLElement>('[data-new-copy]')!;
      const title = ui.body.querySelector<HTMLElement>('[data-title]')!;
      const body = ui.body.querySelector<HTMLElement>('[data-text]')!;
      const files = ui.body.querySelector<HTMLFieldSetElement>('[data-files]')!;
      const choices = files.querySelector('div')!;
      const expiry = ui.body.querySelector('select')!;
      const existing = ui.body.querySelector<HTMLElement>('[data-existing]')!;
      const activeLinks = existing.querySelector('ul')!;
      const shared = ui.body.querySelector<HTMLElement>('[data-shared-copy]')!;
      const url = shared.querySelector('input')!;
      const copy = shared.querySelector<HTMLButtonElement>('[data-copy]')!;
      // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
      const show = shared.querySelector<HTMLButtonElement>('[data-show-link]')!;
      show.addEventListener('click', () => toggleSecretLink(url, show));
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
      create.dataset.create = '';
      const prepare = doc.createElement('button');
      prepare.type = 'button'; prepare.textContent = 'Prepare replacement';
      prepare.dataset.prepare = '';
      const revokeCompared = doc.createElement('button');
      revokeCompared.type = 'button'; revokeCompared.textContent = 'Revoke link';
      revokeCompared.dataset.revoke = '';
      ui.actions.append(status, error, retry, revokeCompared, prepare, create);

      let compareId = inspect?.linkId;
      let preparing = false;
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
        const comparing = !!compareId && !preparing;
        ui.dialog.toggleAttribute('data-comparing-note', comparing);
        ui.dialog.toggleAttribute('data-note-replacement', preparing);
        ui.heading.textContent = comparing ? 'Compare shared copy' : preparing ? 'Share a replacement' : 'Share a copy';
        ui.dialog.setAttribute('aria-label', ui.heading.textContent);
        prepare.hidden = revokeCompared.hidden = !comparing || !view?.comparison;
        prepare.disabled = revokeCompared.disabled = !!busy;
        comparison.hidden = !comparing || !view?.comparison;
        preview.hidden = !view || comparing || (preparing && !!created);
        instructions.hidden = !preparing;
        existing.hidden = comparing || (preparing && !created) || !view?.active_links.length;
        create.hidden = comparing || (preparing && !!created);
        retry.hidden = !!view || !!busy;
        create.disabled = !!busy || !view;
        create.textContent = busy === 'write' ? 'Working…' : pending ? 'Retry create link'
          : preparing ? 'Create replacement link' : 'Create link';
        ui.cancel.disabled = busy === 'write';
        ui.cancel.textContent = created ? 'Close' : 'Cancel';
        files.disabled = expiry.disabled = !!busy || !!pending;
        copy.disabled = !!busy;
        for (const button of activeLinks.querySelectorAll('button')) button.disabled = !!busy || !!pending;
        for (const button of comparison.querySelectorAll('button')) button.disabled = !!busy;
      };
      const compareFile = async (record_id: string, version_key: string, trigger: HTMLButtonElement) => {
        if (busy || !live() || comparison.hidden) return;
        busy = 'review';
        fail(); report('Checking saved versions…'); paint();
        try {
          await fileReview.open(record_id, version_key, live, () => trigger.focus());
        } catch (cause) {
          if (live()) fail(classifyRpcError(cause).copy);
        } finally {
          busy = undefined;
          if (live()) { report(); paint(); }
        }
      };
      const renderLinks = (links: NoteShareLink[]) => {
        existing.hidden = !links.length;
        activeLinks.replaceChildren(...links.map(link => {
          const item = doc.createElement('li');
          const label = doc.createElement('p');
          const role = link.link_id === compareId ? 'Previous link · ' : link.link_id === created?.link.link_id ? 'New link · ' : '';
          label.textContent = `${role}${link.title} · Shared ${dateTime(link.created_at)} · Expires ${dateTime(link.expires_at)}`;
          const revoke = doc.createElement('button');
          revoke.type = 'button';
          revoke.dataset.revoke = '';
          revoke.textContent = link.link_id === compareId ? 'Revoke previous link' : 'Revoke link';
          revoke.addEventListener('click', () => { void revokeLink(link); });
          item.append(label);
          if (view?.can_compare && !created && !preparing) {
            const compare = doc.createElement('button');
            compare.type = 'button'; compare.textContent = 'Compare copy';
            compare.addEventListener('click', () => {
              if (busy || pending || !live()) return;
              compareId = link.link_id;
              void load();
            });
            item.append(compare);
          }
          item.append(revoke);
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
          const reviewed = await callers.review({ ...address, ...(compareId && { compare_link_id: compareId }) });
          if (!live()) return;
          if (compareId && reviewed.comparison?.link.link_id !== compareId) {
            report(); fail('Could not verify the shared copy. Reopen the link list and try again.');
            return;
          }
          view = reviewed;
          if (view.comparison) renderNoteShareComparison(comparison, view, view.comparison, callers.compare && compareFile);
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
          renderLinks(view.active_links);
          ui.body.scrollTop = 0;
          report(notice);
        } catch (cause) {
          if (live()) { report(); fail(classifyRpcError(cause).copy); }
        } finally {
          busy = undefined;
          if (live()) {
            paint();
            if (!comparison.hidden) {
              ui.heading.tabIndex = -1;
              ui.heading.focus({ preventScroll: true });
            }
          }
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
          inspect?.onChange();
          if (compareId === link.link_id && !preparing && inspect) { ui.close(); return; }
          if (compareId === link.link_id) compareId = undefined;
          view.active_links = view.active_links.filter(entry => entry.link_id !== link.link_id);
          if (created?.link.link_id === link.link_id) {
            created = undefined;
            preparing = false;
            shared.hidden = true;
            paintSecretLink(url, '');
          }
          renderLinks(view.active_links);
          report('Link revoked.');
        } catch (cause) {
          if (live()) fail(classifyRpcError(cause).copy);
        } finally {
          busy = undefined;
          if (live()) {
            paint();
            if (error.hidden) (existing.hidden ? create.hidden ? ui.cancel : create : existing.querySelector('h3'))?.focus();
          }
        }
      };
      const publish = async () => {
        if (busy || !view || !live() || create.hidden) return;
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
          inspect?.onChange();
          pending = undefined;
          paintSecretLink(url, created.share_url);
          show.textContent = secretToggleLabel(false, 'the link');
          shared.hidden = false;
          view.active_links = [created.link, ...view.active_links.filter(link => link.link_id !== created?.link.link_id)];
          renderLinks(view.active_links);
          report(preparing && compareId ? 'Replacement created. Share the new link before revoking the previous one.' : 'Link created.');
          url.focus();
          url.select();
        } catch (cause) {
          if (!live()) return;
          const failure = classifyRpcError(cause);
          if (failure.code === 'resource_changed') { pending = undefined; preparing = false; notice = failure.copy; }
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
            await doc.defaultView!.navigator.clipboard.writeText(secretLink(url));
            if (live()) report('Link copied.');
          } catch {
            if (live()) { url.focus(); url.select(); report('Select and copy the link.'); }
          }
        })();
      });
      revokeCompared.addEventListener('click', () => {
        if (view?.comparison) void revokeLink(view.comparison.link);
      });
      prepare.addEventListener('click', () => {
        if (!view?.comparison || busy || !live()) return;
        preparing = true;
        // A detached file, a replacement or a private attachment must never
        // be silently published as part of the next copy.
        for (const input of choices.querySelectorAll('input')) input.checked = false;
        renderLinks(view.active_links);
        fail(); report(); paint();
        ui.body.scrollTop = 0;
        title.tabIndex = -1;
        title.focus({ preventScroll: true });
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
