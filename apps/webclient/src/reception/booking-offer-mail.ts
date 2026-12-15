import { composeDialog, type MailDraft, type MailDraftCreateRequest } from '@recued/contracts';
import { FORM_RENDERER_STYLES, MAIL_COMPOSE_STYLES } from '@recued/ui-shared';
import { mountMailCompose, type MailComposeDeps } from '../mail/mail-compose-host.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export const mountReceptionDraftMail = (
  anchor: HTMLElement, mail: MailComposeDeps, purpose: 'offer' | 'reply',
) => {
  const doc = anchor.ownerDocument;
  const area = doc.createElement('div');
  const style = doc.createElement('style');
  style.textContent = FORM_RENDERER_STYLES + MAIL_COMPOSE_STYLES;
  const host = doc.createElement('div');
  const notice = doc.createElement('p');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  area.append(style, notice, host);
  anchor.after(area);
  const compose = mountMailCompose(host, mail);
  const drafts = mail.drafts!;
  return {
    async save(prepare: (mailbox: string) => Promise<MailDraftCreateRequest>, current: () => boolean): Promise<MailDraft | undefined> {
      notice.hidden = true;
      if (composeDialog(compose.state())) throw new Error(`Close the email you have open before drafting another ${purpose}.`);
      const readiness = await compose.refresh();
      if (!current()) return;
      if (readiness.status === 'unavailable') throw new Error('Could not check your mailboxes. Try again.');
      const sender = readiness.status === 'ready' ? readiness.mailboxes.find(mailbox => mailbox.send_capable) : undefined;
      if (!sender) throw new Error(`Connect a mailbox with send access to draft this ${purpose}.`);
      const input = await prepare(sender.id);
      if (!current()) return;
      try {
        return await drafts.create(input);
      } catch (error) {
        if (classifyRpcError(error).code !== 'mail_draft_not_found' || !current()) throw error;
        // Recreate a deleted draft with the same send reference.
        return drafts.create({ ...input, idempotency_key: crypto.randomUUID() });
      }
    },
    async open(draft: MailDraft, current: () => boolean): Promise<void> {
      try {
        if (await compose.openSaved(draft.draft_id, current, saved => saved.incarnation === draft.incarnation
          && saved.content.reconciliation_id === draft.content.reconciliation_id)) return;
      } catch { /* The saved draft remains recoverable in Mail. */ }
      if (current()) {
        notice.textContent = `${purpose === 'offer' ? 'Offer' : 'Reply'} draft saved in Mail. Open it there to review and send.`;
        notice.hidden = false;
      }
    },
    hasUnsavedChanges: compose.hasUnsavedChanges,
    hasInFlightWork: compose.hasInFlightWork,
    dispose: () => { compose.destroy(); area.remove(); },
  };
};

export const mountBookingOfferMail = (anchor: HTMLElement, mail: MailComposeDeps) =>
  mountReceptionDraftMail(anchor, mail, 'offer');

export type BookingOfferMail = ReturnType<typeof mountBookingOfferMail>;
