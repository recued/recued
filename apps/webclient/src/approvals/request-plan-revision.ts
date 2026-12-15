import {
  CHAT_PLAN_REVISION_NOTE_MAX,
  type ChatPlanRecord, type ChatPlanRevisionRequest, type ChatPlanRevisionResult,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { PendingChatPlan } from './pending-chat-plans-store.js';

export function createPlanRevisionDialog(doc: Document, request?: (input: ChatPlanRevisionRequest) => Promise<ChatPlanRevisionResult>) {
  let active: ReturnType<typeof createFilePickerDialog<ChatPlanRecord>> | undefined;
  let saving = false;
  return {
    pending: () => saving,
    dispose: () => active?.close(),
    open(plan: PendingChatPlan, confirmed: (record: ChatPlanRecord) => void) {
      const argsHash = plan.args_hash;
      if (active || !request || !argsHash || plan.payload_available === false) return;
      const ui = createFilePickerDialog<ChatPlanRecord>(doc, 'Request a revision');
      active = ui;
      const context = doc.createElement('p');
      context.textContent = 'Save your correction with the rejected proposal, then review it in Chat before sending.';
      const label = doc.createElement('label');
      label.htmlFor = 'chat-plan-revision-note';
      label.textContent = 'What should change?';
      const note = doc.createElement('textarea');
      note.id = label.htmlFor;
      note.maxLength = CHAT_PLAN_REVISION_NOTE_MAX;
      note.rows = 5;
      note.style.cssText = 'box-sizing:border-box;width:100%;font:inherit;color:inherit;background:var(--surface,#fff);padding:8px;border:1px solid var(--border,#888);border-radius:6px';
      const status = doc.createElement('p');
      status.setAttribute('role', 'status');
      ui.body.append(context, label, note, status);
      const submit = doc.createElement('button');
      submit.type = 'button';
      submit.textContent = 'Save correction and open Chat';
      ui.actions.append(submit);
      let settled = false;
      const controls = () => {
        submit.disabled = saving || settled || !note.value.trim();
        ui.cancel.disabled = saving;
        note.readOnly = saving;
        submit.textContent = saving ? 'Saving…' : 'Save correction and open Chat';
      };
      const save = async () => {
        if (active !== ui || submit.disabled) return;
        const correction = note.value.trim();
        saving = true;
        controls();
        status.textContent = 'Saving your correction…';
        try {
          const result = await request({ plan_id: plan.plan_id, session_id: plan.session_id, args_hash: argsHash, correction });
          if (!ui.alive()) return;
          if (result.outcome === 'already_resolved') {
            status.textContent = `This proposal is already ${result.status === 'approved' ? 'approved' : 'rejected'}. Your correction is still here.`;
            settled = true;
          } else if (result.outcome === 'changed') {
            status.textContent = 'This proposal changed or is unavailable. Your correction is still here.';
            settled = true;
          } else {
            const record = result.record;
            if (record.plan.plan_id !== plan.plan_id || record.plan.session_id !== plan.session_id
              || record.plan.args_hash !== plan.args_hash || record.plan.status !== 'cancelled' || record.revision_note !== correction) {
              throw new Error('Recued could not confirm the correction. Try again.');
            }
            saving = false;
            ui.close(record);
            confirmed(record);
          }
        } catch (cause) {
          if (ui.alive()) status.textContent = humanizeRpcError(cause);
        } finally {
          saving = false;
          if (ui.alive()) { controls(); note.focus(); }
        }
      };
      note.addEventListener('input', controls);
      submit.addEventListener('click', () => void save());
      ui.signal.addEventListener('abort', () => { if (active === ui) active = undefined; }, { once: true });
      controls();
      ui.show();
      note.focus();
    },
  };
}
