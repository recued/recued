import type { NoteAppendApplyRequest, NoteAppendResult, NoteAppendReview, NoteAppendReviewRequest } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface NoteAppendCallers {
  review(input: NoteAppendReviewRequest): Promise<NoteAppendReview>;
  apply(input: NoteAppendApplyRequest): Promise<NoteAppendResult>;
}

export const createNoteAppendDialog = (doc: Document, callers?: NoteAppendCallers) => {
  let active: { current(): boolean; close(): void } | undefined;
  let saving = false;
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  return {
    pending: () => saving,
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    async open(pair: NoteAppendReviewRequest, current: () => boolean): Promise<NoteAppendResult | null> {
      if (!callers || active || !current()) return null;
      const ui = createFilePickerDialog<NoteAppendResult>(doc, 'Review note append');
      const owner = { current, close: () => ui.close() };
      active = owner;
      const alive = () => ui.alive() && current();
      const status = doc.createElement('p');
      status.setAttribute('role', 'status');
      status.style.cssText = 'flex-basis:100%; margin:0; overflow-wrap:anywhere;';
      const destination = doc.createElement('p');
      const attachments = doc.createElement('fieldset');
      const legend = doc.createElement('legend'); legend.textContent = 'Files to attach';
      const choices = doc.createElement('div'); choices.className = 'file-options';
      attachments.append(legend, choices);

      const section = doc.createElement('pre');
      section.setAttribute('aria-label', 'Section to append');
      section.style.cssText = 'white-space:pre-wrap; overflow-wrap:anywhere; font:inherit;';
      ui.body.tabIndex = 0;
      ui.body.setAttribute('role', 'region');
      ui.body.setAttribute('aria-label', 'Note append preview');
      ui.body.append(destination, attachments, section);
      const confirm = doc.createElement('button');
      confirm.type = 'button'; confirm.textContent = 'Append to note';
      ui.actions.append(status, confirm);
      const report = (message: string) => { status.textContent = message; status.hidden = !message; };

      let review: NoteAppendReview | undefined;
      let attempted: NoteAppendApplyRequest | undefined;
      let loading = false;
      const omitted = new Set<string>();
      const checkboxes = new Map<string, HTMLInputElement>();

      const controls = () => {
        destination.hidden = section.hidden = !review;
        attachments.hidden = !review?.attachments.length;
        attachments.disabled = saving || !!attempted;
        confirm.textContent = saving ? 'Appending…' : attempted ? 'Retry append' : review ? 'Append to note' : 'Review again';
        confirm.disabled = loading;
        confirm.setAttribute('aria-disabled', String(loading || saving));
        ui.cancel.disabled = saving;
        ui.cancel.textContent = attempted && !saving ? 'Close' : 'Cancel';
      };

      const load = async () => {
        if (!alive() || loading || saving || attempted) return;
        loading = true; review = undefined; controls();
        report('Loading append preview…');
        try {
          const next = await callers.review(pair);
          if (!alive()) return;
          if (!/^sha256:[0-9a-f]{64}$/u.test(next?.review_id) || typeof next.destination_title !== 'string'
            || typeof next.section !== 'string' || !Array.isArray(next.attachments)) {
            throw new Error('Could not read the append preview.');
          }
          destination.textContent = 'Append to ' + next.destination_title;
          section.textContent = next.section;
          choices.replaceChildren();
          checkboxes.clear();
          for (const file of next.attachments) {
            const label = doc.createElement('label');
            const choice = doc.createElement('input');
            choice.type = 'checkbox';
            choice.checked = file.state === 'already_attached' || file.state === 'available' && !omitted.has(file.link_id);
            choice.disabled = file.state !== 'available';
            const detail = file.state === 'already_attached' ? 'Already attached'
              : file.state === 'unavailable' ? 'Unavailable' : 'Attached ' + date.format(file.attached_at);
            label.append(choice, doc.createTextNode(file.filename + ' · ' + detail));
            choices.append(label);
            if (file.state === 'available') {
              checkboxes.set(file.link_id, choice);
              choice.addEventListener('change', () => {
                if (choice.checked) omitted.delete(file.link_id);
                else omitted.add(file.link_id);
              });
            }
          }
          review = next;
          report('');
        } catch (error) {
          if (alive()) report(classifyRpcError(error).copy);
        } finally {
          loading = false;
          if (alive()) controls();
        }
      };

      const save = async () => {
        if (!alive() || loading || saving || !review) return;
        const request = attempted ?? {
          ...pair,
          review_id: review.review_id,
          request_id: crypto.randomUUID(),
          attachment_link_ids: [...checkboxes].filter(([, choice]) => choice.checked).map(([id]) => id),
        };
        attempted = request;
        saving = true; controls();
        report('Appending to the destination note…');
        try {
          const result = await callers.apply(request);
          if (!alive()) return;
          if (result?.request_id !== request.request_id || result.note_id !== pair.destination.note_id) {
            throw new Error('The save reply could not be confirmed.');
          }
          ui.close(result);
        } catch (error) {
          if (!alive()) return;
          const failure = classifyRpcError(error);
          if (failure.code === 'resource_changed' || failure.code === 'not_found' || failure.code === 'bad_request') {
            attempted = undefined;
            review = undefined;
            report(failure.code === 'resource_changed' ? 'A note or its files changed. Review the append again.' : failure.copy);
          } else {
            // The transaction may have committed. Reuse the exact review,
            // selection and request ID on every retry until it is confirmed.
            report(failure.copy + ' Retry this append to confirm the save.');
          }
        } finally {
          saving = false;
          if (alive()) controls();
        }
      };

      confirm.addEventListener('click', () => { if (review) void save(); else void load(); });
      ui.show(); ui.cancel.focus({ preventScroll: true });
      void load();
      try { return await ui.result; }
      finally { if (active === owner) active = undefined; }
    },
  };
};
