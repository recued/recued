import {
  customerDayText, exactAmountText,
  type Conn, type CustomerJobBalanceIssued, type CustomerJobBalancePreview, type CustomerJobBalanceRequest, type ServerRpcRegistry,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export type CustomerJobBalanceConn = Conn<Pick<ServerRpcRegistry, 'reception.jobs.balance.preview' | 'reception.jobs.balance.issue'>>;

export const createCustomerJobBalanceDialog = (doc: Document, conn: CustomerJobBalanceConn) => {
  let active: (() => void) | undefined;
  return {
    isOpen: () => active !== undefined,
    dispose: () => { active?.(); },
    open(input: CustomerJobBalanceRequest, onIssued: (invoice: CustomerJobBalanceIssued) => void, onClose: () => void) {
      if (active) return;
      const ui = createFilePickerDialog<never>(doc, 'Review balance invoice');
      active = () => ui.close();
      const description = doc.createElement('p');
      const alert = doc.createElement('p');
      alert.setAttribute('role', 'alert'); alert.tabIndex = -1; alert.hidden = true;
      const summary = doc.createElement('dl');
      summary.tabIndex = -1;
      const confirm = doc.createElement('button');
      confirm.type = 'button';
      ui.body.append(description, alert, summary);
      ui.actions.append(confirm);

      let preview: CustomerJobBalancePreview | undefined;
      let busy = false;
      const controls = () => {
        confirm.textContent = preview ? 'Issue balance invoice' : 'Refresh preview';
        confirm.disabled = busy;
      };
      const show = (value: CustomerJobBalancePreview) => {
        description.textContent = 'Review the invoice for the remaining amount in the customer’s accepted quote.';
        const fields = [
          ['Invoice reference', value.invoice_ref],
          ['Amount', exactAmountText(value.amount, value.currency)],
          ['Net', exactAmountText(value.net, value.currency)],
          ['Included VAT', exactAmountText(value.vat_amount, value.currency)],
          ['Issue date', customerDayText(value.issued_on)],
          ['Due date', customerDayText(value.due_on)],
        ];
        summary.replaceChildren();
        for (const [label, amount] of fields) {
          const term = doc.createElement('dt');
          const detail = doc.createElement('dd');
          term.textContent = label!; detail.textContent = amount!;
          summary.append(term, detail);
        }
        summary.focus();
      };
      const failed = (cause: unknown) => {
        const error = classifyRpcError(cause);
        if (error.code === 'customer_balance_changed' || error.code === 'customer_balance_issued') {
          preview = undefined;
          summary.replaceChildren();
        }
        description.textContent = '';
        alert.textContent = error.copy;
        alert.hidden = false;
        alert.focus();
      };
      const review = async () => {
        busy = true; alert.hidden = true;
        description.textContent = 'Checking the accepted quote and completion…'; controls();
        try {
          const result = await conn('reception.jobs.balance.preview', input);
          if (!ui.alive()) return;
          preview = result; show(result);
        } catch (cause) { if (ui.alive()) failed(cause); }
        finally { if (ui.alive()) { busy = false; controls(); } }
      };
      confirm.onclick = async () => {
        if (busy) return;
        if (!preview) { await review(); return; }
        busy = true; alert.hidden = true; ui.cancel.disabled = true; controls();
        description.textContent = 'Issuing the balance invoice…';
        try {
          const result = await conn('reception.jobs.balance.issue', { ...input, revision: preview.revision }, { replay: false });
          if (!ui.alive()) return;
          ui.close(); onIssued(result);
        } catch (cause) { if (ui.alive()) failed(cause); }
        finally { if (ui.alive()) { busy = false; ui.cancel.disabled = false; controls(); } }
      };
      ui.show();
      void ui.result.then(() => { active = undefined; onClose(); });
      void review();
    },
  };
};
