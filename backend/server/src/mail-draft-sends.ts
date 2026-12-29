/** Which saved draft an email was written from, so that the draft can say it was sent (D-261 § 1.5).
 *
 *  ⛔ Only ever a mark. Nothing here decides about an email or holds one up: when a mark cannot be made, the log says so
 *  and the email goes, or has gone, all the same. */
import { parseMailDraftContent, type MailDraftSource } from '@recued/contracts';
import { preapprovalHash } from './preapproval-invocations.js';
import type { MailDraftStore } from './storage/mail-drafts.js';

export const createMailDraftSends = (deps: {
  store: Pick<MailDraftStore, 'bindSend' | 'markSent'>; ownerId: string; warn?: (message: string) => void;
}) => {
  const failed = (error: unknown): void => {
    (deps.warn ?? console.warn)(`[mail] a saved draft could not be marked as sent: ${error instanceof Error ? error.message : String(error)}`);
  };
  /** A draft that holds exactly this email has this hash. Null when no draft can hold it, as with a file of the run itself. */
  const contentHash = (input: Record<string, unknown>): string | null => {
    // The step's own identity comes with the email, and is no part of it.
    const { instance, body_text, body_html, run_id: _run, recipe_id: _recipe, step_id: _step, ...message } = input;
    try {
      return preapprovalHash(parseMailDraftContent({ ...message, sender_mail_instance: instance,
        body: body_html ?? body_text, body_format: body_html !== undefined ? 'html' : 'text' }));
    } catch { return null; }
  };
  return {
    /** The run about to start sends an email the owner wrote from this draft. */
    starting(runId: string, source: MailDraftSource): void {
      try { deps.store.bindSend(runId, source, deps.ownerId); } catch (error) { failed(error); }
    },
    /** An email has gone out. `source` names its draft when the send was reviewed as one of a draft: Undo Send and a send at a chosen time. */
    async sent(input: Record<string, unknown>, sentAt: number, source?: MailDraftSource): Promise<void> {
      try {
        const people = [input.to, input.cc, input.bcc].flat().filter((entry): entry is string => typeof entry === 'string');
        await deps.store.markSent({ recipients: people, content_hash: contentHash(input), sent_at: sentAt },
          { ...(typeof input.run_id === 'string' ? { run_id: input.run_id } : {}), ...(source ? { source } : {}) }, deps.ownerId);
      } catch (error) { failed(error); }
    },
  };
};
export type MailDraftSends = ReturnType<typeof createMailDraftSends>;
