import {
  canonicalizeEmail, CONTACT_RECIPIENT_GROUP_MEMBER_MAX, CONTACT_RECIPIENT_GROUP_NAME_MAX, isMailboxAddress,
  type ContactRecipientGroup, type ContactRecipientGroupDelete, type ContactRecipientGroupMemberReview,
  type ContactRecipientGroupSave, type ContactRecipientGroupSummary,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { DataContactGetCaller, DataContactListCaller } from './bootstrap-data-route.js';
import { contactRefOption } from './contact-reference-picker.js';

export interface ContactRecipientGroupCallers {
  list(): Promise<{ groups: ContactRecipientGroupSummary[] }>;
  get(args: { id: string }): Promise<ContactRecipientGroup>;
  save(args: ContactRecipientGroupSave): Promise<ContactRecipientGroup>;
  remove(args: ContactRecipientGroupDelete): Promise<{ deleted: boolean }>;
}

interface Dependencies {
  groups: ContactRecipientGroupCallers;
  contacts: DataContactListCaller;
  contact: DataContactGetCaller;
  openMail(request: {
    to: readonly string[];
    isCurrent(): boolean;
    beforePresent(): void;
    onClosed(): void;
  }): Promise<{ opened: boolean; error?: string }>;
}

const warning = (member: ContactRecipientGroupMemberReview): string => {
  if (member.status === 'contact_missing') return 'This contact is no longer available.';
  if (member.status === 'address_unlinked') return 'This address is no longer linked to this contact.';
  return '';
};
const button = (action: string, label: string, key?: string, ariaLabel?: string): string =>
  `<button type="button" data-group-action="${action}"${key === undefined ? '' : ` data-key="${e(key)}"`}${ariaLabel ? ` aria-label="${e(ariaLabel)}"` : ''}>${e(label)}</button>`;

export const createContactRecipientGroups = (doc: Document, deps?: Dependencies) => {
  let active: { current(): boolean; close(restore: boolean): void } | undefined;
  return {
    available: () => deps !== undefined,
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(current: () => boolean, restoreFocus: () => void) {
      if (active || !deps || !current()) return;
      const dialog = doc.createElement('dialog');
      if (typeof dialog.showModal !== 'function') return;
      dialog.className = 'contact-recipient-groups';
      dialog.setAttribute('aria-labelledby', 'contact-recipient-groups-title');
      dialog.innerHTML = `<style>${STYLES}</style>
        <h2 id="contact-recipient-groups-title" tabindex="-1">Recipient groups</h2>
        <div class="contact-recipient-groups-body"></div>
        <footer>
          <p data-error role="alert" hidden></p>
          <p data-progress role="status" hidden></p>
          <div class="contact-recipient-group-actions">
            <button type="button" data-group-action="reload" hidden>Reload saved group</button>
            <button type="button" data-group-action="cancel">Close</button>
            <button type="button" data-group-action="primary" class="contact-recipient-group-primary" hidden></button>
          </div>
        </footer>`;
      const heading = dialog.querySelector('h2')!;
      const body = dialog.querySelector<HTMLElement>('.contact-recipient-groups-body')!;
      const error = dialog.querySelector<HTMLElement>('[data-error]')!;
      const progress = dialog.querySelector<HTMLElement>('[data-progress]')!;
      const primary = dialog.querySelector<HTMLButtonElement>('[data-group-action=primary]')!;
      const cancel = dialog.querySelector<HTMLButtonElement>('[data-group-action=cancel]')!;
      const reload = dialog.querySelector<HTMLButtonElement>('[data-group-action=reload]')!;

      let screen: 'list' | 'detail' | 'edit' | 'delete' = 'list';
      let groups: ContactRecipientGroupSummary[] | null = null;
      let group: ContactRecipientGroup | null = null;
      let edit: ContactRecipientGroup | null = null;
      let pending: 'read' | 'write' | undefined;
      let searchVersion = 0;
      let addressVersion = 0;
      let searchTimer: ReturnType<typeof setTimeout> | undefined;
      let addressChoice: { id: string; name?: string; emails: string[] } | undefined;
      const close = (restore: boolean): void => {
        active = undefined;
        clearTimeout(searchTimer);
        dialog.remove();
        if (restore && current()) restoreFocus();
      };
      active = { current, close };
      const owns = () => active?.close === close && current();

      const showError = (message: string, canReload = false): void => {
        error.textContent = message;
        error.hidden = !message;
        reload.hidden = !canReload;
      };
      const canSave = () => edit !== null && !!edit.name.trim() && edit.members.length > 0
        && edit.members.every(member => member.status === 'ready');
      const canDraft = () => group !== null && group.members.every(member => member.status === 'ready');
      const syncActions = (): void => {
        primary.hidden = screen === 'list';
        primary.textContent = screen === 'edit' ? 'Save group' : screen === 'delete' ? 'Delete group' : 'Draft email';
        primary.setAttribute('aria-disabled', String(!!pending || (screen === 'edit' && !canSave()) || (screen === 'detail' && !canDraft())));
        cancel.textContent = screen === 'edit' || screen === 'delete' ? 'Cancel' : 'Close';
        cancel.setAttribute('aria-disabled', String(pending === 'write'));
        body.inert = !!pending;
      };
      const perform = async (message: string, work: () => Promise<void>, write = false): Promise<void> => {
        if (!owns() || pending) return;
        pending = write ? 'write' : 'read';
        showError('');
        progress.textContent = message;
        progress.hidden = false;
        syncActions();
        try { await work(); }
        catch (failure) {
          if (owns()) {
            if (!dialog.open) dialog.showModal();
            const described = classifyRpcError(failure);
            showError(described.copy, group !== null && described.code === 'conflict');
          }
        } finally {
          if (owns()) {
            pending = undefined;
            progress.hidden = true;
            syncActions();
            // The view can change while its body is inert.
            if (!dialog.contains(doc.activeElement)) heading.focus();
          }
        }
      };

      const renderMembers = (members: ContactRecipientGroupMemberReview[], editing = false): string =>
        members.length ? `<ul aria-label="Group members">${members.map(member => {
          const label = member.name?.trim() || member.email;
          const issue = warning(member);
          return `<li><div><strong>${e(label)}</strong>${label === member.email ? '' : `<div>${e(member.email)}</div>`}
            ${issue ? `<div class="contact-recipient-group-warning">${e(issue)}</div>` : ''}</div>
            ${editing ? `<div class="contact-recipient-group-actions">
              ${button('address', 'Change address', member.contact_id, `Change address for ${label}`)}
              ${button('remove-member', 'Remove', member.contact_id, `Remove ${label}`)}</div>` : ''}</li>`;
        }).join('')}</ul>` : '<p>No members selected.</p>';
      const render = (): void => {
        clearTimeout(searchTimer);
        searchVersion++;
        addressVersion++;
        addressChoice = undefined;
        heading.textContent = screen === 'edit' ? (group ? 'Edit recipient group' : 'New recipient group')
          : screen === 'delete' ? 'Delete recipient group?' : screen === 'detail' ? group!.name : 'Recipient groups';
        if (screen === 'list') {
          body.innerHTML = groups === null ? button('list', 'Load recipient groups') : `
            ${button('new', 'New group')}
            ${groups.length ? `<ul aria-label="Saved recipient groups">${groups.map(item => `<li>
              ${button('open', item.name, item.id)} <span>${item.member_count} ${item.member_count === 1 ? 'recipient' : 'recipients'}</span></li>`).join('')}</ul>`
              : '<p>No recipient groups yet.</p>'}`;
        } else if (screen === 'detail' && group) {
          body.innerHTML = `<div class="contact-recipient-group-actions">
            ${button('list', 'All groups')}${button('edit', 'Edit group')}${button('delete', 'Delete group…')}
          </div>
          ${canDraft() ? '' : '<p role="alert" class="contact-recipient-group-warning">Review the flagged members before drafting an email.</p>'}
          ${renderMembers(group.members)}`;
        } else if (screen === 'edit' && edit) {
          body.innerHTML = `<label>Group name <input data-name maxlength="${CONTACT_RECIPIENT_GROUP_NAME_MAX}" value="${e(edit.name)}" required></label>
            <label>Find contacts <input data-query type="search" maxlength="512" placeholder="Name, email, phone, company or alias"></label>
            <div data-matches></div><div data-address></div>
            <h3>Members</h3><div data-members>${renderMembers(edit.members, true)}</div>`;
        } else if (screen === 'delete' && group) {
          body.innerHTML = `<p>Delete <strong>${e(group.name)}</strong> from your recipient groups?</p>`;
        }
        body.scrollTop = 0;
        syncActions();
        (screen === 'edit' ? body.querySelector<HTMLInputElement>('[data-name]') : null)?.focus();
        if (!body.contains(doc.activeElement)) heading.focus();
      };

      const list = (): void => { void perform('Loading recipient groups…', async () => {
        const result = await deps.groups.list();
        if (!owns()) return;
        groups = result.groups;
        group = edit = null;
        screen = 'list';
        render();
      }); };
      const read = (id: string): void => { void perform('Loading group…', async () => {
        const result = await deps.groups.get({ id });
        if (!owns()) return;
        group = result;
        edit = null;
        screen = 'detail';
        render();
      }); };
      const editGroup = (source: ContactRecipientGroup | null): void => {
        const id = source?.id ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
        edit = { id, name: source?.name ?? '', revision: source?.revision ?? 0, members: source?.members.slice() ?? [] };
        screen = 'edit';
        showError('');
        render();
      };
      const search = (query: string): void => {
        const matches = body.querySelector<HTMLElement>('[data-matches]')!;
        clearTimeout(searchTimer);
        const ticket = ++searchVersion;
        matches.textContent = query ? 'Searching contacts…' : '';
        if (!query) return;
        searchTimer = setTimeout(() => { void (async () => {
          try {
            const result = await deps.contacts({ query, limit: 12 });
            if (!owns() || ticket !== searchVersion) return;
            const contacts = result.contacts.filter(contact => contact.contact_id && !contact.merged_into);
            matches.innerHTML = contacts.length ? `<ul aria-label="Matching contacts">${contacts.map(contact => {
              const option = contactRefOption(contact);
              return `<li>${button('address', option.label, contact.contact_id)}${option.sublabel ? ` <span>${e(option.sublabel)}</span>` : ''}</li>`;
            }).join('')}</ul>${result.total > result.contacts.length ? '<p>Enter a more specific search to narrow the results.</p>' : ''}`
              : '<p>No matching contacts.</p>';
          } catch (failure) {
            if (!owns() || ticket !== searchVersion) return;
            matches.innerHTML = `<p role="alert">${e(humanizeRpcError(failure))}</p>${button('retry-search', 'Retry contact search')}`;
          }
        })(); }, 200);
      };
      const chooseAddress = async (id: string): Promise<void> => {
        const draft = edit;
        if (!draft) return;
        const panel = body.querySelector<HTMLElement>('[data-address]')!;
        const ticket = ++addressVersion;
        const stillChoosing = () => owns() && edit === draft && ticket === addressVersion;
        addressChoice = undefined;
        panel.innerHTML = '<p role="status">Checking email addresses…</p>';
        try {
          const { contact, identifiers } = await deps.contact({ email: id });
          if (!stillChoosing()) return;
          const selected = draft.members.find(member => member.contact_id === id);
          const used = new Set(draft.members.filter(member => member.contact_id !== id).map(member => member.email));
          const emails = contact && !contact.merged_into
            ? [...new Set([contact.email, ...(identifiers?.emails ?? [])].map(canonicalizeEmail))]
              .filter(email => isMailboxAddress(email) && !used.has(email)) : [];
          addressChoice = { id, name: contact?.name, emails };
          panel.innerHTML = contact && emails.length ? `<label>Email address for ${e(contact.name?.trim() || contact.email)}
            <select data-email><option value="">Choose an address</option>${emails.map(email =>
              `<option value="${e(email)}"${email === selected?.email ? ' selected' : ''}>${e(email)}</option>`).join('')}</select></label>
            <div class="contact-recipient-group-actions">${button('cancel-address', 'Cancel address selection')}
              <button type="button" data-group-action="use-address"${selected && emails.includes(selected.email) ? '' : ' disabled'}>
                ${selected ? 'Use this address' : 'Add to group'}</button></div>`
            : `<p role="status">${contact ? 'No unused email address is available for this contact.' : 'This contact is no longer available.'}</p>${button('cancel-address', 'Close address selection')}`;
        } catch (failure) {
          if (!stillChoosing()) return;
          panel.innerHTML = `<p role="alert">${e(humanizeRpcError(failure))}</p>${button('address', 'Retry address check', id)}
            ${button('cancel-address', 'Cancel address selection')}`;
        }
        panel.querySelector<HTMLElement>('select, button')?.focus();
      };
      const paintMembers = (): void => {
        body.querySelector<HTMLElement>('[data-members]')!.innerHTML = renderMembers(edit!.members, true);
        showError('');
        syncActions();
      };
      const closeAddress = (): void => {
        addressVersion++;
        addressChoice = undefined;
        body.querySelector<HTMLElement>('[data-address]')!.replaceChildren();
        body.querySelector<HTMLInputElement>('[data-query]')?.focus();
      };
      const useAddress = (): void => {
        const email = body.querySelector<HTMLSelectElement>('[data-email]')?.value;
        if (!edit || !addressChoice || !email || !addressChoice.emails.includes(email)) {
          body.querySelector<HTMLSelectElement>('[data-email]')?.focus();
          return;
        }
        const index = edit.members.findIndex(member => member.contact_id === addressChoice!.id);
        const member: ContactRecipientGroupMemberReview = { contact_id: addressChoice.id, name: addressChoice.name, email, status: 'ready' };
        if (index < 0 && edit.members.length >= CONTACT_RECIPIENT_GROUP_MEMBER_MAX) {
          showError(`A group can have up to ${CONTACT_RECIPIENT_GROUP_MEMBER_MAX} members.`);
          return;
        }
        if (index < 0) edit.members.push(member);
        else edit.members[index] = member;
        closeAddress();
        paintMembers();
      };
      const save = (): void => {
        if (!edit || !canSave()) return;
        const { id, name, revision, members } = edit;
        void perform('Saving recipient group…', async () => {
          const saved = await deps.groups.save({ id, name: name.trim(), expected_revision: revision,
            members: members.map(({ contact_id, email }) => ({ contact_id, email })) });
          if (!owns()) return;
          group = saved;
          edit = null;
          screen = 'detail';
          render();
        }, true);
      };
      const remove = (): void => {
        if (!group) return;
        const { id, revision } = group;
        void perform('Deleting recipient group…', async () => {
          await deps.groups.remove({ id, expected_revision: revision });
          if (!owns()) return;
          groups = groups?.filter(item => item.id !== id) ?? [];
          group = null;
          screen = 'list';
          render();
        }, true);
      };
      const draft = (): void => {
        if (!group || !canDraft()) return;
        const previous = group;
        void perform('Checking recipients…', async () => {
          const latest = await deps.groups.get({ id: previous.id });
          if (!owns()) return;
          group = latest;
          if (!canDraft() || latest.revision !== previous.revision) {
            render();
            if (canDraft()) showError('This group changed. Review the current members before drafting.');
            return;
          }
          const opened = await deps.openMail({ to: latest.members.map(member => member.email), isCurrent: owns,
            beforePresent: () => dialog.close(), onClosed: () => { if (current()) restoreFocus(); } });
          if (!owns()) return;
          if (opened.opened) close(false);
          else {
            if (!dialog.open) dialog.showModal();
            showError(opened.error ?? 'The email could not be opened. Try again.');
          }
        });
      };
      const dismiss = (): void => {
        if (pending === 'write') return;
        if (pending || (screen !== 'edit' && screen !== 'delete')) { close(true); return; }
        edit = null;
        screen = group ? 'detail' : 'list';
        showError('');
        render();
      };

      dialog.addEventListener('input', event => {
        const input = event.target as HTMLInputElement;
        if (!edit || !owns() || pending) return;
        if (input.hasAttribute('data-name')) { edit.name = input.value; syncActions(); }
        if (input.hasAttribute('data-query')) search(input.value.trim());
      });
      dialog.addEventListener('change', event => {
        const select = event.target as HTMLSelectElement;
        const use = body.querySelector<HTMLButtonElement>('[data-group-action=use-address]');
        if (select.hasAttribute('data-email') && use) use.disabled = !select.value;
      });
      dialog.addEventListener('click', event => {
        const target = (event.target as Element).closest<HTMLButtonElement>('[data-group-action]');
        if (!target || !owns()) return;
        const action = target.dataset.groupAction;
        const key = target.dataset.key;
        if (action === 'cancel') { dismiss(); return; }
        if (pending) return;
        switch (action) {
          case 'list': list(); break;
          case 'open': if (key) read(key); break;
          case 'reload': if (group) read(group.id); break;
          case 'new': editGroup(null); break;
          case 'edit': editGroup(group); break;
          case 'delete': screen = 'delete'; showError(''); render(); break;
          case 'address': if (key) void chooseAddress(key); break;
          case 'retry-search': search(body.querySelector<HTMLInputElement>('[data-query]')!.value.trim()); break;
          case 'cancel-address': closeAddress(); break;
          case 'use-address': useAddress(); break;
          case 'remove-member':
            if (edit) {
              edit.members = edit.members.filter(member => member.contact_id !== key);
              closeAddress();
              paintMembers();
            }
            break;
          case 'primary':
            if (screen === 'edit') save();
            else if (screen === 'delete') remove();
            else if (screen === 'detail') draft();
            break;
        }
      });
      dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
      doc.body.append(dialog);
      render();
      dialog.showModal();
      heading.focus();
      list();
    },
  };
};

const STYLES = `
.contact-recipient-groups {
  width:min(36rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px); box-sizing:border-box;
  padding:0; overflow:hidden; border:1px solid var(--border); border-radius:12px;
  background:var(--surface); color:var(--fg); font:inherit;
}
.contact-recipient-groups[open] { display:flex; flex-direction:column; }
.contact-recipient-groups::backdrop { background:#0006; }
.contact-recipient-groups h2, .contact-recipient-groups footer { flex:none; margin:0; padding:12px 16px; overflow-wrap:anywhere; }
.contact-recipient-groups h2 { font-size:1.2rem; border-bottom:1px solid var(--border); }
.contact-recipient-groups footer { border-top:1px solid var(--border); }
.contact-recipient-groups footer .contact-recipient-group-actions { justify-content:flex-end; }
.contact-recipient-groups footer p { margin:0 0 8px; }
.contact-recipient-groups-body { min-height:0; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; padding:12px 16px; }
.contact-recipient-groups h3 { font-size:1rem; margin:12px 0 4px; }
.contact-recipient-groups label { display:block; margin:0 0 12px; }
.contact-recipient-groups :is(button, input, select) {
  box-sizing:border-box; min-height:40px; padding:6px 10px; max-width:100%; font:inherit;
  border:1px solid var(--border); border-radius:6px; background:var(--surface); color:inherit;
}
.contact-recipient-groups :is(input, select) { display:block; width:100%; margin-top:4px; }
.contact-recipient-groups .contact-recipient-group-primary { background:var(--accent); color:var(--on-accent); border-color:var(--accent); }
.contact-recipient-groups button:is(:disabled, [aria-disabled=true]) { opacity:.56; }
.contact-recipient-group-actions { display:flex; gap:8px; flex-wrap:wrap; }
.contact-recipient-groups ul { list-style:none; padding:0; margin:8px 0; }
.contact-recipient-groups li { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:8px 0; border-bottom:1px solid var(--border); }
.contact-recipient-groups [data-address]:not(:empty) { border:1px solid var(--border); border-radius:8px; padding:12px; margin:12px 0; }
.contact-recipient-groups :is([data-error], .contact-recipient-group-warning) { color:var(--danger,var(--fg)); }
.contact-recipient-groups [hidden] { display:none !important; }
`;
