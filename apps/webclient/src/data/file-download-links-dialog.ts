import { counted } from '@recued/ui-shared';
import type {
  ActiveFileDownloadLink, ActiveNoteShare, FileDownloadActivity, FileDownloadLinkCreated, FileDownloadLinkCreateRequest, FileDownloadLinkCursor, FileDownloadLinkLifetime,
  FileDownloadLinkListActiveRequest, FileDownloadLinkListActiveResult,
  FileDownloadLinkRevokeRequest, FileDownloadLinkSummary, FileDownloadRecipientLinkCreateRequest, FileLibraryVersionHistory,
  FileAttachmentSelection, FileDownloadSetCreated, FileDownloadSetCreateRequest, FileDownloadSetFile,
  FileDownloadSetReplaceVersionRequest, FileDownloadSetSummary,
} from '@recued/contracts';
import { canonicalizeEmail, FILE_DOWNLOAD_LINK_LIFETIMES, isMailboxAddress } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { paintSecretLink, secretLink, secretToggleLabel, toggleSecretLink } from '../shell/secret-on-screen.js';
import { createNoteShareDialog, type NoteShareCallers } from './note-share-dialog.js';
import { createSharedVersionReview, type SharedVersionReviewCallers } from './shared-version-review.js';

export interface FileDownloadLinkCallers {
  notes?: NoteShareCallers;
  compare?: SharedVersionReviewCallers;
  list: (args: { record_id: string }) => Promise<FileDownloadLinkSummary[]>;
  listActive: (args: FileDownloadLinkListActiveRequest) => Promise<FileDownloadLinkListActiveResult>;
  create: (args: FileDownloadLinkCreateRequest) => Promise<FileDownloadLinkCreated>;
  createRecipient?: (args: FileDownloadRecipientLinkCreateRequest) => Promise<FileDownloadLinkCreated>;
  listRecipientSenders?: () => Promise<Array<{ slug: string; account_email: string }>>;
  revoke: (args: FileDownloadLinkRevokeRequest) => Promise<{ revoked: true }>;
  createSet?: (args: FileDownloadSetCreateRequest) => Promise<FileDownloadSetCreated>;
  revokeSet?: (args: { link_id: string }) => Promise<{ revoked: true }>;
  replaceSetVersion?: (args: FileDownloadSetReplaceVersionRequest) => Promise<FileDownloadSetSummary>;
  versions?: (args: { record_id: string }) => Promise<FileLibraryVersionHistory | undefined>;
}

const dateTime = (at: number): string =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const recipientLabel = (doc: Document, link: FileDownloadLinkSummary): HTMLSpanElement => {
  const label = doc.createElement('span');
  label.textContent = `Specific recipient · ${link.recipient_email ?? 'Inbox unavailable'}`;
  if (link.recipient_verified_at != null) label.textContent += ` · Verified ${dateTime(link.recipient_verified_at)}`;
  return label;
};

const downloadActivityLabel = (doc: Document, activity: FileDownloadActivity, verified = false): HTMLSpanElement => {
  const label = doc.createElement('span');
  const count = activity.completed_count;
  label.textContent = count === 0 ? 'No recorded downloads'
    : `${count} ${verified ? 'verified' : 'completed'} download${count === 1 ? '' : 's'}`;
  if (activity.last_completed_at !== null) label.textContent += ` · Last ${dateTime(activity.last_completed_at)}`;
  return label;
};

const lifetimePicker = `<label>Link expires in <select name="lifetime">
  <option value="hour">1 hour</option><option value="day" selected>1 day</option>
  <option value="week">7 days</option><option value="month">30 days</option>
</select></label>`;

const versionLabel: Record<ActiveFileDownloadLink['version_status'], string> = {
  current: 'Current version', older: 'Older version', unavailable: 'Shared version unavailable',
};

export const createFileDownloadLinksDialog = (doc: Document, callers?: FileDownloadLinkCallers) => {
  let editor: { close: (restoreFocus: boolean) => void; current: () => boolean } | undefined;
  return {
    sync() { if (editor && !editor.current()) editor.close(false); },
    dispose() { editor?.close(false); },
    open(recordId: string, history: FileLibraryVersionHistory, current: () => boolean, restoreFocus: () => void,
      replacement?: { original: ActiveFileDownloadLink; onChange(): void }) {
      if (!callers || editor || !current()) return;
      const dialog = doc.createElement('dialog');
      dialog.className = 'file-download-links-dialog';
      dialog.setAttribute('aria-labelledby', 'file-download-links-title');
      dialog.innerHTML = `
        <form>
          <h2 id="file-download-links-title">Download links</h2>
          <div class="file-download-links-body">
            <label data-audience hidden>Who can download <select name="audience">
              <option value="anyone">Anyone with the link</option><option value="recipient">Specific recipient</option>
            </select></label>
            <p data-access-description>Anyone with the link can download the selected version until it expires or you revoke it.</p>
            <label>File version <select name="version"></select></label>
            ${lifetimePicker}
            <div data-recipient hidden>
              <label>Recipient email <input name="recipient" type="email" maxlength="254" autocomplete="off" /></label>
              <label>Send code from <select name="sender"></select></label>
              <p role="status" data-sender-status></p>
              <button type="button" data-retry-senders hidden>Retry loading mailboxes</button>
            </div>
            <div data-share hidden>
              <label>Download link <input type="url" readonly /></label>
              <button type="button" data-copy>Copy link</button>
              <button type="button" data-show-link>Show the link</button>
            </div>
            <p role="status" data-status></p>
            <p role="alert" data-error hidden></p>
            <section aria-label="Active download links">
              <h3>Active download links</h3>
              <p data-list-status></p>
              <button type="button" data-retry hidden>Retry loading links</button>
              <ul></ul>
            </section>
          </div>
          <footer>
            <button type="button" data-close>Close</button>
            <button type="submit" data-create>Create download link</button>
          </footer>
        </form>`;
      const form = dialog.querySelector('form')!;
      const version = form.querySelector<HTMLSelectElement>('[name=version]')!;
      const lifetime = form.querySelector<HTMLSelectElement>('[name=lifetime]')!;
      const audience = form.querySelector<HTMLSelectElement>('[name=audience]')!;
      const description = form.querySelector<HTMLElement>('[data-access-description]')!;
      const recipientFields = form.querySelector<HTMLElement>('[data-recipient]')!;
      const email = form.querySelector<HTMLInputElement>('[name=recipient]')!;
      const sender = form.querySelector<HTMLSelectElement>('[name=sender]')!;
      const senderStatus = form.querySelector<HTMLElement>('[data-sender-status]')!;
      const retrySenders = form.querySelector<HTMLButtonElement>('[data-retry-senders]')!;
      form.querySelector<HTMLElement>('[data-audience]')!.hidden =
        !history.recipient_links_supported || !callers.createRecipient || !callers.listRecipientSenders;
      const originalRecipient = replacement?.original.recipient_email;
      if (replacement) {
        const heading = form.querySelector('h2')!;
        heading.textContent = 'Prepare replacement';
        const notice = doc.createElement('p');
        notice.textContent = 'This creates a new link. The original stays active until revoked or expired.';
        description.before(notice);
        if (originalRecipient) {
          audience.value = 'recipient';
          email.value = originalRecipient;
          email.readOnly = true;
        }
      }
      const share = form.querySelector<HTMLElement>('[data-share]')!;
      const url = share.querySelector('input')!;
      const copy = share.querySelector<HTMLButtonElement>('[data-copy]')!;
      // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
      const show = share.querySelector<HTMLButtonElement>('[data-show-link]')!;
      show.addEventListener('click', () => toggleSecretLink(url, show));
      const status = form.querySelector<HTMLElement>('[data-status]')!;
      const error = form.querySelector<HTMLElement>('[data-error]')!;
      const listStatus = form.querySelector<HTMLElement>('[data-list-status]')!;
      const list = form.querySelector('ul')!;
      const retry = form.querySelector<HTMLButtonElement>('[data-retry]')!;
      const close = form.querySelector<HTMLButtonElement>('[data-close]')!;
      const create = form.querySelector<HTMLButtonElement>('[data-create]')!;
      const selections = [history.current, ...history.older];
      for (const [index, entry] of selections.entries()) {
        const option = doc.createElement('option');
        option.value = entry.file_id;
        const older = history.older[index - 1];
        option.textContent = older ? `${entry.filename} · ${dateTime(older.saved_at)}` : `Current · ${entry.filename}`;
        version.append(option);
      }

      let busy = false;
      let writing = false;
      let links: FileDownloadLinkSummary[] = [];
      let created: FileDownloadLinkCreated | undefined;
      let request: FileDownloadLinkCreateRequest | undefined;
      let loadingSenders = false;
      let sendersLoaded = false;
      const namedRecipient = () => audience.value === 'recipient';
      const owner = { current, close: (focus: boolean) => {
        if (editor !== owner) return;
        editor = undefined;
        dialog.close();
        dialog.remove();
        if (focus && current()) restoreFocus();
      } };
      const live = () => editor === owner && current();
      const setError = (message: string) => { error.textContent = message; error.hidden = !message; };
      const showError = (cause: unknown) => setError(cause instanceof Error ? cause.message : 'Download links are unavailable.');
      const syncRecipientFields = () => {
        const protectedLink = namedRecipient();
        recipientFields.hidden = !protectedLink;
        description.textContent = protectedLink
          ? 'This file requires a code sent to the recipient’s inbox. Share the link once it’s created.'
          : 'Anyone with the link can download the selected version until it expires or you revoke it.';
        email.required = sender.required = protectedLink;
        email.disabled = busy || !protectedLink;
        sender.disabled = busy || !protectedLink || loadingSenders || sender.options.length < 2;
        create.disabled = busy || (protectedLink && sender.disabled);
        retrySenders.disabled = busy || loadingSenders;
      };
      const setBusy = (value: boolean, mutating = false) => {
        busy = value;
        writing = value && mutating;
        form.setAttribute('aria-busy', String(value));
        version.disabled = lifetime.disabled = copy.disabled = retry.disabled = value;
        audience.disabled = value || !!originalRecipient;
        syncRecipientFields();
        close.disabled = writing;
        for (const button of list.querySelectorAll('button')) button.disabled = value;
      };

      const renderLinks = () => {
        list.replaceChildren(...links.map(link => {
          const item = doc.createElement('li');
          const label = doc.createElement('span');
          label.textContent = `${link.filename} · Version saved ${dateTime(link.version_saved_at)} · Expires ${dateTime(link.expires_at)}`;
          const revoke = doc.createElement('button');
          revoke.type = 'button';
          revoke.textContent = link.link_id === replacement?.original.link_id ? 'Revoke previous link' : 'Revoke link';
          revoke.addEventListener('click', () => void revokeLink(link));
          const details = doc.createElement('div');
          details.className = 'file-active-link-details';
          details.append(label);
          if (link.recipient_email !== undefined) details.append(recipientLabel(doc, link));
          if (link.download_activity) details.append(downloadActivityLabel(doc, link.download_activity, link.recipient_email !== undefined));
          item.append(details, revoke);
          return item;
        }));
        listStatus.textContent = links.length === 0 ? 'No active links for this file.' : '';
      };

      const revokeLink = async (link: FileDownloadLinkSummary) => {
        if (busy) return;
        setError('');
        status.textContent = '';
        setBusy(true, true);
        try {
          await callers.revoke({ record_id: recordId, link_id: link.link_id });
          if (!live()) return;
          links = links.filter(item => item.link_id !== link.link_id);
          if (created?.link.link_id === link.link_id) {
            share.hidden = true;
            paintSecretLink(url, '');
            created = undefined;
          }
          renderLinks();
          status.textContent = 'Download link revoked.';
          replacement?.onChange();
        } catch (cause) {
          if (live()) showError(cause);
        } finally {
          if (live()) { setBusy(false); close.focus(); }
        }
      };

      const load = async () => {
        if (busy) return;
        retry.hidden = true;
        listStatus.textContent = 'Loading links…';
        setError('');
        setBusy(true);
        try {
          const result = await callers.list({ record_id: recordId });
          if (!live()) return;
          links = result;
          renderLinks();
        } catch (cause) {
          if (!live()) return;
          listStatus.textContent = '';
          showError(cause);
          retry.hidden = false;
        } finally {
          if (live()) setBusy(false);
        }
      };

      const loadSenders = async () => {
        if (!callers.listRecipientSenders || loadingSenders || !namedRecipient()) return;
        loadingSenders = true;
        retrySenders.hidden = true;
        senderStatus.textContent = 'Loading mailboxes…';
        syncRecipientFields();
        try {
          const senders = await callers.listRecipientSenders();
          if (!live()) return;
          const placeholder = doc.createElement('option');
          placeholder.value = '';
          placeholder.textContent = 'Choose a mailbox';
          sender.replaceChildren(placeholder, ...senders.map(mailbox => {
            const option = doc.createElement('option');
            option.value = mailbox.slug;
            option.textContent = mailbox.account_email ? `${mailbox.account_email} · ${mailbox.slug}` : mailbox.slug;
            return option;
          }));
          sendersLoaded = senders.length > 0;
          senderStatus.textContent = sendersLoaded ? '' : 'Connect a mailbox that can send email to create this link.';
          retrySenders.hidden = sendersLoaded;
        } catch {
          if (live()) {
            senderStatus.textContent = 'Mailboxes could not be loaded.';
            retrySenders.hidden = false;
          }
        } finally {
          loadingSenders = false;
          if (live()) syncRecipientFields();
        }
      };

      const save = async () => {
        if (busy) return;
        const entry = selections.find(item => item.file_id === version.value);
        if (!entry) return;
        const recipient_email = namedRecipient() ? canonicalizeEmail(email.value) : undefined;
        if (originalRecipient !== undefined && (!originalRecipient || recipient_email !== originalRecipient)) {
          setError('The original recipient could not be confirmed. Reopen the link list.');
          return;
        }
        if (namedRecipient() && (!callers.createRecipient || !sender.value || sender.disabled
          || !isMailboxAddress(email.value.trim()))) {
          setError('Enter one recipient email address and choose a sending mailbox.');
          return;
        }
        setError('');
        status.textContent = '';
        setBusy(true, true);
        try {
          request ??= {
            request_id: crypto.randomUUID(), record_id: recordId, version_id: entry.file_id,
            selection_revision: entry.selection_revision, lifetime: lifetime.value as FileDownloadLinkLifetime,
          };
          const result = recipient_email
            ? await callers.createRecipient!({ ...request, recipient_email, sender: sender.value })
            : await callers.create(request);
          if (!live()) return;
          if (recipient_email && result.link.recipient_email !== recipient_email)
            throw new Error('The server could not confirm a link for this recipient.');
          request = undefined;
          created = result;
          replacement?.onChange();
          paintSecretLink(url, result.share_url);
          show.textContent = secretToggleLabel(false, 'the link');
          share.hidden = false;
          status.textContent = `Download link created. Expires ${dateTime(result.link.expires_at)}.`;
          links = [result.link, ...links.filter(link => link.link_id !== result.link.link_id)];
          renderLinks();
          url.focus();
          url.select();
        } catch (cause) {
          if (live()) showError(cause);
        } finally {
          if (live()) {
            setBusy(false);
            if (doc.activeElement === doc.body || doc.activeElement === dialog) create.focus();
          }
        }
      };

      const changed = () => {
        request = undefined;
        created = undefined;
        share.hidden = true;
        paintSecretLink(url, '');
        status.textContent = '';
        setError('');
      };
      for (const control of [version, lifetime, sender, audience]) control.addEventListener('change', changed);
      email.addEventListener('input', changed);
      audience.addEventListener('change', () => {
        syncRecipientFields();
        if (!sendersLoaded) void loadSenders();
      });
      retrySenders.addEventListener('click', () => void loadSenders());
      form.addEventListener('submit', event => { event.preventDefault(); void save(); });
      retry.addEventListener('click', () => void load());
      close.addEventListener('click', () => owner.close(true));
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!writing) owner.close(true);
      });
      dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
      copy.addEventListener('click', async () => {
        const link = created;
        if (!link) return;
        try {
          await doc.defaultView!.navigator.clipboard.writeText(link.share_url);
          if (live() && created === link) status.textContent = 'Download link copied.';
        } catch {
          if (live() && created === link) { url.focus(); url.select(); status.textContent = 'The link is selected. Copy it to share.'; }
        }
      });
      editor = owner;
      doc.body.append(dialog);
      dialog.showModal();
      close.focus();
      if (originalRecipient) void loadSenders();
      void load();
    },
  };
};

export const createFileDownloadSetDialog = (doc: Document, createSet?: FileDownloadLinkCallers['createSet']) => {
  let editor: { close: (restoreFocus: boolean) => void; current: () => boolean } | undefined;
  return {
    sync() { if (editor && !editor.current()) editor.close(false); },
    dispose() { editor?.close(false); },
    open(files: FileAttachmentSelection[], current: () => boolean, restoreFocus: () => void, refresh: () => void) {
      if (!createSet || editor || !current()) return;
      const dialog = doc.createElement('dialog');
      dialog.className = 'file-download-links-dialog';
      dialog.setAttribute('aria-labelledby', 'file-download-set-title');
      dialog.innerHTML = `
        <form>
          <h2 id="file-download-set-title">Share selected files</h2>
          <div class="file-download-links-body">
            <p>Anyone with the link can download these saved versions until it expires or you revoke it.</p>
            ${lifetimePicker}
            <div data-share hidden>
              <label>Download link <input type="url" readonly></label>
              <button type="button" data-copy>Copy link</button>
              <button type="button" data-show-link>Show the link</button>
            </div>
            <p role="status"></p>
            <p role="alert" hidden></p>
            <ul aria-label="Files to share"></ul>
          </div>
          <footer>
            <button type="button" data-close>Cancel</button>
            <button type="submit" data-create>Create download link</button>
          </footer>
        </form>`;
      const form = dialog.querySelector('form')!;
      const lifetime = dialog.querySelector<HTMLSelectElement>('[name=lifetime]')!;
      const share = dialog.querySelector<HTMLElement>('[data-share]')!;
      const url = share.querySelector('input')!;
      const copy = share.querySelector<HTMLButtonElement>('[data-copy]')!;
      // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
      const show = share.querySelector<HTMLButtonElement>('[data-show-link]')!;
      show.addEventListener('click', () => toggleSecretLink(url, show));
      const status = dialog.querySelector<HTMLElement>('[role=status]')!;
      const error = dialog.querySelector<HTMLElement>('[role=alert]')!;
      const list = dialog.querySelector('ul')!;
      const close = dialog.querySelector<HTMLButtonElement>('[data-close]')!;
      const create = dialog.querySelector<HTMLButtonElement>('[data-create]')!;
      for (const file of files) {
        const item = doc.createElement('li');
        const name = doc.createElement('strong');
        const saved = doc.createElement('span');
        name.textContent = file.filename;
        saved.textContent = file.version_saved_at === undefined ? 'Current saved version' : `Saved ${dateTime(file.version_saved_at)}`;
        item.append(name, saved);
        list.append(item);
      }

      let busy = false, refreshNeeded = false;
      let request: FileDownloadSetCreateRequest | undefined;
      const owner = { current, close: (focus: boolean) => {
        if (editor !== owner) return;
        editor = undefined;
        dialog.close();
        dialog.remove();
        if (focus && current()) restoreFocus();
      } };
      const live = () => editor === owner && current();
      const setBusy = (value: boolean) => {
        busy = value;
        form.setAttribute('aria-busy', String(value));
        close.disabled = create.disabled = value;
        lifetime.disabled = value || !!request || !!secretLink(url) || refreshNeeded;
      };
      const save = async () => {
        if (busy || secretLink(url) || !live()) return;
        if (refreshNeeded) {
          owner.close(false);
          refresh();
          return;
        }
        error.hidden = true;
        status.textContent = 'Creating download link…';
        setBusy(true);
        try {
          request ??= {
            request_id: crypto.randomUUID(),
            lifetime: lifetime.value as FileDownloadLinkLifetime,
            files: files.map(file => ({
              record_id: file.file_id, version_id: file.file_id, selection_revision: file.selection_revision,
            })),
          };
          const result = await createSet(request);
          if (!live()) return;
          paintSecretLink(url, result.share_url);
          show.textContent = secretToggleLabel(false, 'the link');
          share.hidden = false;
          status.textContent = `Link created for ${counted(result.link.files.length, 'file')}. Expires ${dateTime(result.link.expires_at)}.`;
          close.textContent = 'Done';
          create.hidden = true;
          copy.focus();
        } catch (cause) {
          if (!live()) return;
          const failure = classifyRpcError(cause);
          refreshNeeded = failure.code === 'resource_changed' || failure.code === 'file_not_found';
          status.textContent = '';
          error.textContent = refreshNeeded ? 'A selected version changed. Refresh the file list and choose the files to share again.' : failure.copy;
          error.hidden = false;
          create.textContent = refreshNeeded ? 'Refresh files' : 'Retry creating link';
        } finally {
          if (live()) {
            setBusy(false);
            if (!secretLink(url)) create.focus();
          }
        }
      };
      form.addEventListener('submit', event => { event.preventDefault(); void save(); });
      close.addEventListener('click', () => owner.close(true));
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!busy) owner.close(true);
      });
      dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
      copy.addEventListener('click', async () => {
        try {
          await doc.defaultView!.navigator.clipboard.writeText(secretLink(url));
          if (live()) status.textContent = 'Download link copied.';
        } catch {
          if (live()) { url.focus(); url.select(); status.textContent = 'The link is selected. Copy it to share.'; }
        }
      });
      editor = owner;
      doc.body.append(dialog);
      dialog.showModal();
      close.focus();
    },
  };
};

const openSharedVersionReplacement = (opts: {
  doc: Document;
  file: FileDownloadSetFile & { member: NonNullable<FileDownloadSetFile['member']> };
  signal: AbortSignal;
  read(): Promise<FileLibraryVersionHistory | undefined>;
  save(version: FileAttachmentSelection, requestId: string): Promise<FileDownloadSetSummary>;
}): Promise<FileDownloadSetSummary | null> => {
  const { doc, file } = opts;
  const ui = createFilePickerDialog<FileDownloadSetSummary>(doc, 'Replace shared version', opts.signal);
  const shared = doc.createElement('p');
  shared.textContent = `Currently shared · ${file.filename} · Saved ${dateTime(file.version_saved_at)}`;
  const label = doc.createElement('label');
  label.textContent = 'Replacement version';
  const select = doc.createElement('select');
  label.append(select);
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert'); error.tabIndex = -1; error.hidden = true;
  const retry = doc.createElement('button');
  retry.type = 'button'; retry.textContent = 'Reload versions'; retry.hidden = true;
  const replace = doc.createElement('button');
  replace.type = 'button'; replace.textContent = 'Replace shared version'; replace.disabled = true;
  const versions = new Map<string, FileAttachmentSelection>();
  let requestId: string | undefined;
  let writing = false;

  const showError = (cause: unknown) => {
    error.textContent = humanizeRpcError(cause);
    error.hidden = false;
    error.focus();
  };

  const load = async () => {
    if (!ui.alive() || writing) return;
    versions.clear(); requestId = undefined;
    retry.hidden = error.hidden = label.hidden = true;
    replace.disabled = true;
    status.textContent = 'Loading saved versions…';
    try {
      const history = await opts.read();
      if (!ui.alive()) return;
      const empty = doc.createElement('option');
      empty.value = ''; empty.textContent = 'Choose a saved version';
      select.replaceChildren(empty);
      if (history?.current.file_id === file.record_id) {
        for (const [index, version] of [history.current, ...history.older].entries()) {
          const older = history.older[index - 1];
          if ((older?.version_key ?? history.current_version_key) === file.member.version_key) continue;
          const option = doc.createElement('option');
          option.value = version.file_id;
          option.textContent = older ? `${version.filename} · Saved ${dateTime(older.saved_at)}` : `Current · ${version.filename}`;
          select.append(option); versions.set(version.file_id, version);
        }
      }
      label.hidden = versions.size === 0;
      status.textContent = versions.size ? 'Guests can use the same shared page. Old download links for this file will ask them to reopen it.'
        : 'There is no other saved version available for this file.';
      if (versions.size) select.focus();
    } catch (cause) {
      if (ui.alive()) { status.textContent = ''; retry.hidden = false; showError(cause); }
    }
  };

  select.addEventListener('change', () => {
    requestId = undefined; error.hidden = true;
    replace.disabled = !versions.has(select.value);
  });
  retry.addEventListener('click', () => { void load(); });
  replace.addEventListener('click', () => {
    const version = versions.get(select.value);
    if (!version || writing || !ui.alive()) return;
    requestId ??= doc.defaultView!.crypto.randomUUID();
    writing = replace.disabled = select.disabled = ui.cancel.disabled = true;
    error.hidden = true;
    status.textContent = 'Publishing replacement…';
    void opts.save(version, requestId).then(result => {
      if (ui.alive()) ui.close(result);
    }, cause => {
      if (!ui.alive()) return;
      writing = replace.disabled = select.disabled = ui.cancel.disabled = false;
      status.textContent = '';
      showError(cause);
    });
  });
  ui.body.append(shared, label, status, error, retry);
  ui.show();
  ui.actions.append(replace);
  void load();
  return ui.result;
};

const ACTIVE_LINKS_SPLIT_QUERY = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
type ActiveDownloadLink = ActiveFileDownloadLink | FileDownloadSetSummary | ActiveNoteShare;

const activeLinkName = (link: ActiveDownloadLink) => 'note_id' in link ? 'Note · ' + link.title : 'files' in link
  ? `${link.files.length} shared file${link.files.length === 1 ? '' : 's'}`
  : link.current_filename ?? link.filename;

const noteSummary = (link: ActiveNoteShare) => {
  const text = { changed: 'Text changed', same: 'Text matches', unavailable: 'Saved note unavailable' }[link.text_status];
  const count = link.files_to_review || link.file_count;
  return text + (count ? ' · ' + count + (count === 1 ? ' file' : ' files') + (link.files_to_review ? ' to review' : '') : '');
};

const expiryLabel = (at: number) => {
  const remaining = at - Date.now();
  return (remaining <= 0 ? 'Expiry passed · ' : remaining <= FILE_DOWNLOAD_LINK_LIFETIMES.day ? 'Expires soon · ' : 'Expires ') + dateTime(at);
};

export const createActiveFileDownloadLinksDialog = (doc: Document, callers?: FileDownloadLinkCallers) => {
  let editor: { close: (restoreFocus: boolean) => void; current: () => boolean } | undefined;
  return {
    sync() { if (editor && !editor.current()) editor.close(false); },
    dispose() { editor?.close(false); },
    open(current: () => boolean, restoreFocus: () => void, openFile: (recordId: string) => void) {
      if (!callers || editor || !current()) return;
      const dialog = doc.createElement('dialog');
      dialog.className = 'file-download-links-dialog';
      dialog.dataset.activeFileDownloadLinks = '';
      dialog.setAttribute('aria-labelledby', 'file-active-download-links-title');
      dialog.innerHTML = `
        <div class="file-download-links-frame">
          <h2 id="file-active-download-links-title">Active download links</h2>
          <div class="file-download-links-body file-active-links-body">
            <div class="file-active-links-inventory">
              <p hidden>Files and shared notes · Earliest expiry first</p>
              <ul aria-label="Download links" role="list"></ul>
            </div>
            <div class="file-active-links-dock" hidden></div>
          </div>
          <footer>
            <div class="file-active-links-feedback">
              <p role="status"></p>
              <p role="alert" hidden></p>
            </div>
            <div class="file-active-link-actions">
              <button type="button" data-more hidden>Load more links</button>
              <button type="button" data-close>Close</button>
            </div>
          </footer>
        </div>`;
      const body = dialog.querySelector<HTMLElement>('.file-active-links-body')!;
      const inventory = dialog.querySelector<HTMLElement>('.file-active-links-inventory')!;
      const scope = inventory.querySelector('p')!;
      const dock = dialog.querySelector<HTMLElement>('.file-active-links-dock')!;
      const status = dialog.querySelector<HTMLElement>('[role=status]')!;
      const readError = dialog.querySelector<HTMLElement>('[role=alert]')!;
      const list = dialog.querySelector('ul')!;
      const more = dialog.querySelector<HTMLButtonElement>('[data-more]')!;
      const close = dialog.querySelector<HTMLButtonElement>('[data-close]')!;
      const split = doc.defaultView!.matchMedia(ACTIVE_LINKS_SPLIT_QUERY);
      const detail = doc.createElement('section');
      detail.id = 'active-download-link-detail';
      detail.className = 'file-active-links-detail';
      detail.setAttribute('aria-label', 'Selected download link');
      detail.tabIndex = -1;
      type Row = { link: ActiveDownloadLink; item: HTMLLIElement; button: HTMLButtonElement };
      const rows: Row[] = [];
      let selected: Row | undefined;
      let next: FileDownloadLinkCursor | undefined;
      let busy = false;
      let writing = false;
      let replacement: AbortController | undefined;
      const noteReview = createNoteShareDialog(doc, callers.notes);
      const fileReview = createSharedVersionReview(doc, callers.compare);
      const fileReplacement = createFileDownloadLinksDialog(doc, callers);

      const owner = { current, close: (focus: boolean) => {
        if (editor !== owner) return;
        editor = undefined;
        split.removeEventListener('change', placeDetail);
        noteReview.dispose();
        fileReview.dispose();
        fileReplacement.dispose();
        replacement?.abort(); replacement = undefined;
        dialog.close();
        dialog.remove();
        if (focus && current()) restoreFocus();
      } };
      const live = () => editor === owner && current();
      const setError = (error: HTMLElement, message: string) => {
        error.textContent = message;
        error.hidden = !message;
      };
      const setBusy = (value: boolean, mutating = false) => {
        busy = value;
        writing = value && mutating;
        list.setAttribute('aria-busy', String(value));
        more.disabled = value;
        close.disabled = writing;
        for (const row of rows) row.button.disabled = value;
        for (const button of detail.querySelectorAll('button')) button.disabled = value;
      };
      const reveal = (scroller: HTMLElement, target: HTMLElement, adjacent = target) => {
        const viewport = scroller.getBoundingClientRect();
        const bounds = target.getBoundingClientRect();
        const extra = adjacent.getBoundingClientRect();
        const top = Math.min(bounds.top, extra.top);
        const bottom = Math.max(bounds.bottom, extra.bottom);
        const inset = 8;
        if (top < viewport.top + inset) scroller.scrollTop += top - viewport.top - inset;
        else if (bottom > viewport.bottom - inset) {
          scroller.scrollTop += Math.min(bottom - viewport.bottom + inset, top - viewport.top - inset);
        }
      };
      const detailScroller = () => split.matches ? dock : body;
      const placeDetail = () => {
        dock.hidden = !split.matches || !selected;
        if (!selected) { detail.remove(); return; }
        const parent = split.matches ? dock : selected.item;
        if (detail.parentElement === parent) return;
        const focused = doc.activeElement as HTMLElement | null;
        parent.append(detail);
        if (focused && detail.contains(focused)) {
          focused.focus({ preventScroll: true });
          reveal(detailScroller(), focused);
        } else if (!split.matches) {
          reveal(body, selected.button);
        } else {
          reveal(inventory, selected.button);
        }
      };
      const textElement = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, text: string) => {
        const element = doc.createElement(tag);
        element.textContent = text;
        return element;
      };
      const showRowSummary = (row: Row) => {
        const { button, link } = row;
        const subtitle = 'note_id' in link ? noteSummary(link) : 'files' in link
          ? link.files.slice(0, 2).map(file => file.filename).join(', ')
            + (link.files.length > 2 ? ` +${link.files.length - 2} more` : '')
          : (link.recipient_email !== undefined ? 'Specific recipient · ' : '') + versionLabel[link.version_status];
        button.replaceChildren(
          textElement('strong', activeLinkName(link)),
          textElement('span', subtitle),
          textElement('span', expiryLabel(link.expires_at)),
        );
        const changed = 'note_id' in link ? link.text_status !== 'same' || link.files_to_review > 0
          : 'files' in link ? link.files.some(file => file.version_status !== 'current') : link.version_status !== 'current';
        if ('files' in link && changed) button.append(textElement('span', 'Versions to review'));
        button.toggleAttribute('data-review', changed);
        button.toggleAttribute('data-expiring', link.expires_at - Date.now() <= FILE_DOWNLOAD_LINK_LIFETIMES.day);
      };
      // Review a child dialog against this visit only. Reload after a write:
      // new links can sort on either side of the current page cursor.
      const visit = (trigger: HTMLButtonElement) => {
        let changed = false;
        return {
          onChange: () => { changed = true; },
          close: () => {
            if (!live()) return;
            if (!changed) { trigger.focus({ preventScroll: true }); return; }
            selectRow();
            rows.length = 0; next = undefined; list.replaceChildren();
            more.hidden = true; close.focus();
            void load(true);
          },
        };
      };
      const reviewVersion = async (trigger: HTMLButtonElement, record_id: string, action:
        { compare: string } | { replace: ActiveFileDownloadLink }) => {
        if (!live() || busy) return;
        setBusy(true);
        setError(readError, '');
        status.textContent = 'Checking saved versions…';
        try {
          const child = visit(trigger);
          if ('compare' in action) {
            await fileReview.open(record_id, action.compare, live, child.close);
          } else {
            const history = await callers.versions?.({ record_id });
            if (!live()) return;
            if (!history || history.current.file_id !== record_id) throw new Error('This file has changed. Reopen the link list.');
            if (action.replace.recipient_email !== undefined && (!action.replace.recipient_email
              || !history.recipient_links_supported || !callers.createRecipient || !callers.listRecipientSenders))
              throw new Error('The original recipient cannot be verified for a new link.');
            fileReplacement.open(record_id, history, live, child.close, { original: action.replace, onChange: child.onChange });
          }
        } catch (cause) {
          if (live()) setError(readError, humanizeRpcError(cause));
        } finally {
          if (live()) {
            status.textContent = ''; setBusy(false);
            if (!readError.hidden) trigger.focus();
          }
        }
      };
      const addCompare = (host: HTMLElement, file: FileDownloadSetFile | ActiveFileDownloadLink, key?: string) => {
        if (!callers.compare || file.version_status !== 'older' || !key) return;
        const compare = textElement('button', 'Compare versions');
        compare.type = 'button';
        compare.setAttribute('aria-label', 'Compare versions of ' + file.filename);
        compare.addEventListener('click', () => void reviewVersion(compare, file.record_id, { compare: key }));
        host.append(compare);
      };
      const renderMembers = (row: Row, link: FileDownloadSetSummary) => {
        const expanded = new Set(Array.from(detail.querySelectorAll<HTMLDetailsElement>('details[open]'), history => history.dataset.recordId));
        const members = doc.createElement('ul');
        members.className = 'file-active-links-members';
        members.setAttribute('aria-label', 'Shared versions');
        members.setAttribute('role', 'list');
        for (const file of link.files) {
          const entry = doc.createElement('li');
          const info = doc.createElement('div');
          info.className = 'file-active-link-details';
          info.append(
            textElement('strong', file.filename),
            textElement('span', `${versionLabel[file.version_status]} · Saved ${dateTime(file.version_saved_at)}`),
          );
          if (file.download_activity) info.append(downloadActivityLabel(doc, file.download_activity));
          if (file.earlier_download_activity?.length) {
            const history = doc.createElement('details');
            history.dataset.recordId = file.record_id;
            history.open = expanded.has(file.record_id);
            const previous = doc.createElement('ul');
            previous.setAttribute('aria-label', 'Earlier version downloads');
            previous.setAttribute('role', 'list');
            for (const version of file.earlier_download_activity) {
              const item = doc.createElement('li');
              item.append(
                textElement('span', `${version.filename} · Saved ${dateTime(version.version_saved_at)}`),
                downloadActivityLabel(doc, version),
              );
              previous.append(item);
            }
            history.append(textElement('summary', 'Earlier version downloads'), previous);
            info.append(history);
          }
          entry.append(info);
          const member = file.member;
          addCompare(info, file, member?.version_key);
          if (member && callers.replaceSetVersion && callers.versions) {
            const replace = textElement('button', 'Replace shared version');
            replace.type = 'button';
            replace.setAttribute('aria-label', `Replace shared version of ${file.filename}`);
            replace.dataset.replaceSharedFile = String(member.file_index);
            replace.addEventListener('click', () => void replaceVersion(row, { ...file, member }, replace));
            entry.append(replace);
          }
          members.append(entry);
        }
        return members;
      };
      const showDetail = (row: Row) => {
        const { link } = row;
        const header = doc.createElement('header');
        header.className = 'file-active-links-detail-header';
        const info = doc.createElement('div');
        info.className = 'file-active-link-details';
        info.append(textElement('h3', activeLinkName(link)), textElement('span', expiryLabel(link.expires_at)));
        if ('note_id' in link) {
          info.append(textElement('span', noteSummary(link)), textElement('span', 'Shared ' + dateTime(link.created_at)));
        } else if (!('files' in link)) {
          const sharedName = link.current_filename && link.current_filename !== link.filename ? ` · ${link.filename}` : '';
          info.append(textElement('span', `${versionLabel[link.version_status]}${sharedName} · Saved ${dateTime(link.version_saved_at)}`));
          if (link.download_activity) info.append(downloadActivityLabel(doc, link.download_activity, link.recipient_email !== undefined));
        }
        info.append('recipient_email' in link && link.recipient_email !== undefined
          ? recipientLabel(doc, link) : textElement('span', 'Anyone with the link'));
        const actions = doc.createElement('div');
        actions.className = 'file-active-link-actions';
        const actionError = textElement('p', '');
        actionError.setAttribute('role', 'alert');
        actionError.hidden = true;
        if ('note_id' in link && callers.notes && link.text_status !== 'unavailable') {
          const compare = textElement('button', 'Compare copy');
          compare.type = 'button';
          compare.addEventListener('click', () => {
            if (busy || !live()) return;
            const child = visit(compare);
            noteReview.open({ note_id: link.note_id, note_created_at: link.note_created_at }, live, child.close,
              { linkId: link.link_id, onChange: child.onChange });
          });
          actions.append(compare);
        }
        if ('current_filename' in link && link.current_filename !== null) {
          addCompare(actions, link, link.version_key);
          if (callers.versions && link.recipient_email !== null) {
            const prepare = textElement('button', 'Prepare replacement');
            prepare.type = 'button';
            prepare.addEventListener('click', () => void reviewVersion(prepare, link.record_id, { replace: link }));
            actions.append(prepare);
          }
          const open = textElement('button', 'Open file');
          open.type = 'button';
          open.addEventListener('click', () => {
            if (busy || !live()) return;
            owner.close(false);
            openFile(link.record_id);
          });
          actions.append(open);
        }
        if ('note_id' in link ? callers.notes : !('files' in link) || callers.revokeSet) {
          const revoke = textElement('button', 'files' in link ? 'Revoke shared link' : 'Revoke link');
          revoke.type = 'button';
          revoke.dataset.revokeLink = '';
          revoke.addEventListener('click', () => void revokeLink(row, revoke, actionError));
          actions.append(revoke);
        }
        header.append(info, actions, actionError);
        if ('files' in link) {
          const members = renderMembers(row, link);
          detail.replaceChildren(header, textElement('h4', 'Shared versions'), members);
        } else {
          detail.replaceChildren(header);
        }
      };
      const selectRow = (row?: Row) => {
        selected?.button.setAttribute('aria-expanded', 'false');
        selected?.button.removeAttribute('aria-controls');
        selected = row;
        if (row) {
          row.button.setAttribute('aria-expanded', 'true');
          row.button.setAttribute('aria-controls', detail.id);
          detail.replaceChildren();
          showDetail(row);
        }
        placeDetail();
        dock.scrollTop = 0;
      };
      const addRow = (link: ActiveDownloadLink) => {
        const item = doc.createElement('li');
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'file-active-links-row';
        button.setAttribute('aria-expanded', 'false');
        const row = { link, item, button };
        showRowSummary(row);
        button.addEventListener('click', () => {
          if (busy || !live()) return;
          if (selected === row && !split.matches) selectRow();
          else {
            if (selected !== row) selectRow(row);
            if (split.matches) {
              detail.focus({ preventScroll: true });
              reveal(dock, detail.firstElementChild as HTMLElement);
            } else {
              const heading = detail.querySelector('h3')!;
              reveal(body, heading, button);
            }
          }
        });
        rows.push(row);
        item.append(button);
        list.append(item);
      };
      const focusRow = (index: number) => {
        const row = rows[index];
        if (row) {
          row.button.focus({ preventScroll: true });
          reveal(split.matches ? inventory : body, row.button);
        } else {
          (more.hidden ? close : more).focus();
        }
      };

      const replaceVersion = async (
        row: Row, file: FileDownloadSetFile & { member: NonNullable<FileDownloadSetFile['member']> },
        opener: HTMLButtonElement,
      ) => {
        if (busy || !live() || !callers.versions || !callers.replaceSetVersion) return;
        const { versions, replaceSetVersion } = callers;
        const controller = new AbortController();
        replacement = controller;
        status.textContent = '';
        setBusy(true, true);
        try {
          const updated = await openSharedVersionReplacement({
            doc, file, signal: controller.signal,
            read: () => versions({ record_id: file.record_id }),
            save: (version, request_id) => replaceSetVersion({
              link_id: row.link.link_id, file_index: file.member.file_index, expected_revision: file.member.revision,
              record_id: file.record_id, version_id: version.file_id, selection_revision: version.selection_revision, request_id,
            }),
          });
          if (!live() || !updated) return;
          row.link = updated;
          showRowSummary(row);
          showDetail(row);
          status.textContent = 'Shared version replaced.';
        } finally {
          if (replacement === controller) replacement = undefined;
          if (live()) {
            setBusy(false);
            const focusTarget = opener.isConnected ? opener : detail.querySelector<HTMLElement>(
              `[data-replace-shared-file="${file.member.file_index}"]`,
            ) ?? row.button;
            focusTarget.focus({ preventScroll: true });
            reveal(focusTarget === row.button && split.matches ? inventory : detailScroller(), focusTarget);
          }
        }
      };

      const revokeLink = async (row: Row, revokeButton: HTMLButtonElement, error: HTMLElement) => {
        if (busy || !live()) return;
        const { link } = row;
        const index = rows.indexOf(row);
        setError(error, '');
        status.textContent = 'Revoking link…';
        setBusy(true, true);
        let revoked = false;
        try {
          if ('note_id' in link) await callers.notes!.revoke({ note_id: link.note_id, note_created_at: link.note_created_at, link_id: link.link_id });
          else if ('files' in link) await callers.revokeSet!({ link_id: link.link_id });
          else await callers.revoke({ record_id: link.record_id, link_id: link.link_id });
          if (!live()) return;
          rows.splice(index, 1);
          row.item.remove();
          selectRow(split.matches ? rows[Math.min(index, rows.length - 1)] : undefined);
          revoked = true;
          const notice = 'note_id' in link ? 'Shared copy revoked.' : 'Download link revoked.';
          status.textContent = rows.length || next ? notice : notice + ' No active download links.';
        } catch (cause) {
          if (live()) {
            status.textContent = '';
            setError(error, humanizeRpcError(cause));
          }
        } finally {
          if (live()) {
            setBusy(false);
            if (revoked) focusRow(Math.min(index, rows.length - 1));
            else {
              revokeButton.focus({ preventScroll: true });
              reveal(detailScroller(), revokeButton, error);
            }
          }
        }
      };
      const load = async (fromButton = false) => {
        if (busy || !live()) return;
        const previousLength = rows.length;
        const focusAtStart = doc.activeElement;
        setError(readError, '');
        status.textContent = 'Loading links…';
        setBusy(true);
        let loaded = false;
        try {
          const page = await callers.listActive({
            ...(next && { cursor: next }),
            ...(callers.revokeSet && { include_sets: true }),
            ...(callers.notes && { include_notes: true }),
          });
          if (!live()) return;
          const entries: ActiveDownloadLink[] = [...page.links, ...(page.sets ?? []), ...(page.notes ?? [])];
          scope.hidden = page.notes === undefined;
          entries.sort((a, b) => a.expires_at - b.expires_at || (a.link_id < b.link_id ? -1 : 1));
          entries.forEach(addRow);
          next = page.next_cursor;
          if (!previousLength && split.matches) selectRow(rows[0]);
          more.hidden = !next;
          more.textContent = 'Load more links';
          status.textContent = rows.length ? '' : 'No active download links.';
          loaded = true;
        } catch (cause) {
          if (!live()) return;
          const failure = classifyRpcError(cause);
          status.textContent = '';
          setError(readError, failure.code === 'unknown_method' ? 'Update your Recued server to see links for all saved files.' : failure.copy);
          more.hidden = failure.code === 'unknown_method';
          more.textContent = 'Retry loading links';
        } finally {
          if (live()) {
            setBusy(false);
            if (fromButton && (doc.activeElement === focusAtStart || doc.activeElement === more || !dialog.contains(doc.activeElement))) {
              if (loaded) focusRow(previousLength);
              else (more.hidden ? close : more).focus();
            }
          }
        }
      };
      more.addEventListener('click', () => void load(true));
      close.addEventListener('click', () => owner.close(true));
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!writing) owner.close(true);
      });
      dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
      editor = owner;
      split.addEventListener('change', placeDetail);
      doc.body.append(dialog);
      dialog.showModal();
      close.focus();
      void load();
    },
  };
};

export const FILE_DOWNLOAD_LINKS_STYLES = `
.file-download-links-dialog { width:min(37rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px); box-sizing:border-box;
  color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:12px; overflow:hidden; padding:0; }
.file-download-links-dialog::backdrop { background:#0006; }
.file-download-links-dialog :is(form,.file-download-links-frame) { display:flex; flex-direction:column; max-height:calc(100dvh - 26px); }
.file-download-links-dialog h2, .file-download-links-dialog footer { flex:none; margin:0; padding:12px 16px; }
.file-download-links-dialog h2 { font-size:1.2rem; border-bottom:1px solid var(--border); }
.file-download-links-dialog footer { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; border-top:1px solid var(--border); }
.file-download-links-body { min-height:0; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; padding:0 16px 14px; }
.file-download-links-body label { display:grid; gap:4px; margin-block:12px; }
.file-download-links-dialog button, .file-download-links-dialog select, .file-download-links-dialog input {
  min-height:44px; min-width:0; padding:6px 10px; border:1px solid var(--border); border-radius:6px;
  color:inherit; background:var(--surface); font:inherit; }
.file-download-links-dialog [data-create] { background:var(--accent); color:var(--accent-fg, white); border-color:transparent; }
.file-download-links-dialog button:disabled { opacity:.56; }
.file-download-links-dialog [role=alert] { color:var(--danger); }
.file-download-links-dialog [hidden] { display:none; }
.file-download-links-body ul { padding:0; margin:0; list-style:none; }
.file-download-links-body li { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;
  border-top:1px solid var(--border); padding-block:8px; }
.file-active-link-details { display:grid; flex:1 1 16rem; gap:4px; min-width:0; }
.file-active-link-details span { color:var(--muted); font-size:.875rem; }
.file-active-link-actions { display:flex; flex-wrap:wrap; gap:8px; }
.file-download-links-body [role=status]:empty { margin:0; }
.file-active-link-details summary { cursor:pointer; padding-block:4px; }

[data-active-file-download-links] .file-active-links-body { padding:0; }
[data-active-file-download-links] footer { align-items:center; justify-content:space-between; }
[data-active-file-download-links] footer .file-active-link-actions { margin-inline-start:auto; }
.file-active-links-feedback { flex:1 1 12rem; min-width:0; overflow-wrap:anywhere; }
.file-active-links-feedback p { margin:0; font-size:.875rem; }
.file-active-links-feedback:not(:has([role=status]:not(:empty),[role=alert]:not([hidden]))) { flex-basis:0; }
.file-active-links-inventory { min-width:0; padding:8px 10px; }
.file-active-links-inventory > p { color:var(--muted); font-size:.8125rem; margin:4px 12px 8px; }
.file-active-links-inventory > ul > li { display:block; border:0; padding:4px 0; }
.file-download-links-dialog .file-active-links-row {
  display:grid; gap:2px; width:100%; padding:9px 12px; text-align:start; cursor:pointer; border-color:transparent;
}
.file-active-links-row strong, .file-active-links-row span {
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden;
}
.file-active-links-row span { color:var(--muted); font-size:.8125rem; }
.file-active-links-row[data-review] strong { color:var(--accent); }
.file-active-links-row[data-expiring] span:nth-child(3) { color:var(--fg); font-weight:600; }
.file-download-links-dialog .file-active-links-row[aria-expanded=true] {
  border-color:color-mix(in srgb, var(--accent) 45%, var(--border));
  background:color-mix(in srgb, var(--accent) 9%, var(--surface));
}
@media (hover:hover) {
  .file-download-links-dialog .file-active-links-row:hover {
    background:color-mix(in srgb, var(--accent) 6%, var(--surface));
  }
}
.file-active-links-detail { min-width:0; padding:12px 12px 4px; }
.file-active-links-inventory .file-active-links-detail {
  margin:6px 0 8px; border:1px solid var(--border); border-radius:8px;
}
.file-active-links-detail-header { display:grid; gap:12px; }
.file-active-links-detail .file-active-link-details { gap:4px; }
.file-active-links-detail h3 { margin:0; font-size:1.08rem; line-height:1.34; }
.file-active-links-detail h4 { margin:20px 0 6px; font-size:.875rem; }
.file-active-links-detail-header [role=alert] {
  margin:0; padding:8px 10px; border-radius:6px; font-size:.875rem;
  background:color-mix(in srgb, var(--danger) 8%, var(--surface));
}
.file-download-links-dialog [data-revoke-link] { color:var(--danger); }
.file-active-links-members > li { padding-block:12px; align-items:flex-start; }
.file-active-links-members details > ul { margin-block-start:4px; }
.file-active-links-members details li { display:grid; gap:2px; padding-block:6px; }
@media ${ACTIVE_LINKS_SPLIT_QUERY} {
  [data-active-file-download-links] { width:min(70rem, calc(100vw - 32px)); }
  [data-active-file-download-links]:has(.file-active-links-dock:not([hidden])) .file-download-links-frame {
    height:min(44rem, calc(100dvh - 26px));
  }
  .file-active-links-body:has(.file-active-links-dock:not([hidden])) {
    display:grid; grid-template-columns:minmax(18rem, 1fr) minmax(0, 1.8fr);
    flex:1; overflow:hidden;
  }
  .file-active-links-inventory, .file-active-links-dock { overflow:auto; overscroll-behavior:contain; }
  .file-active-links-inventory { border-inline-end:1px solid var(--border); }
  .file-active-links-detail { padding:18px 20px; }
  .file-active-links-detail h3 { font-size:1.22rem; }
}
`;
