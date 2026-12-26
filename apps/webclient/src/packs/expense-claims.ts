import { datetimeInputValue, counted } from '@recued/ui-shared';
import { type ExpenseClaim, type ExpenseClaimAction, type ExpenseClaimChange, type ExpenseClaimCreate,
  type ExpenseClaimsOverview, type ExpenseClaimSummary } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import type { FilePreviewCallers } from '../files/file-preview.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { claimAmount, claimCsv, claimPacket } from './expense-claim-packet.js';
import { fileNameOf } from '../shell/file-name.js';

export interface ExpenseClaimsCaller {
  overview: (args: { period: string }) => Promise<ExpenseClaimsOverview>;
  read: (args: { id: string }) => Promise<ExpenseClaim>;
  create: (args: ExpenseClaimCreate) => Promise<ExpenseClaim>;
  change: (args: ExpenseClaimChange) => Promise<ExpenseClaim>;
  file: FilePreviewCallers['read'];
}

// Start with the day visible on the owner's device. Only the calendar date
// confirmed in the form goes into the claim.
const today = () => datetimeInputValue(Date.now()).slice(0, 10);
const money = (minor: number | bigint, currency: string) => currency + ' ' + claimAmount(minor, currency);
const state = (claim: ExpenseClaimSummary) =>
  claim.status === 'submitted' && claim.paid_minor ? 'Partly paid' :
    ({ draft: 'Draft', submitted: 'Submitted', paid: 'Paid', void: 'Void' })[claim.status];

const styles = `
dialog.expense-claims { width:min(620px,94vw); max-height:90dvh; }
.expense-claims fieldset { min-width:0; padding:0; margin:0; border:0; }
.expense-claims h3 { margin:16px 0 6px; font-size:1.04rem; }
.expense-claims p { margin:6px 0 10px; }
.expense-claims label.field { display:grid; gap:4px; margin:10px 0; grid-template-columns:minmax(0,1fr); }
.expense-claims .field input { font:inherit; width:100%; min-width:0; box-sizing:border-box; padding:8px; min-height:44px;
  background:var(--surface,#fff); color:inherit; border:1px solid var(--border,#888); border-radius:6px; }
.expense-claims .purchase { padding:10px 0; min-height:32px; border-top:1px solid var(--border,#888); }
.expense-claims .purchase input { width:20px; height:20px; flex:none; }
.expense-claims .purchase span { flex:1; }
.expense-claims .purchase small { display:block; font-size:.92em; }
.expense-claims button { max-width:100%; overflow-wrap:anywhere; white-space:normal; min-height:44px; }
.expense-claims button.claim { display:block; width:100%; text-align:left; margin:6px 0; }
.expense-claims button.primary { background:var(--fg,#222); color:var(--surface,#fff); }
.expense-claims [role=alert] { color:var(--danger,#b42318); margin-bottom:10px; }
.expense-claims [role=alert]:empty, .expense-claims [role=status]:empty { display:none; }
.expense-claims .choices { max-height:32dvh; overflow:auto; overscroll-behavior:contain; }
`;

export function openExpenseClaims(doc: Document, rpc: ExpenseClaimsCaller, signal: AbortSignal) {
  const ui = createFilePickerDialog(doc, 'Reimbursements', signal);
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') => {
    const el = doc.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const button = (name: string, run: () => void, cls = '') => {
    const el = node('button', name, cls);
    el.type = 'button';
    el.addEventListener('click', run);
    return el;
  };
  const field = (title: string, type = 'text', value = '') => {
    const label = node('label', title, 'field');
    const input = node('input');
    input.type = type; input.value = value; input.maxLength = 160;
    label.append(input);
    return { label, input };
  };
  const feedback = node('div'), error = node('div'), screen = node('fieldset');
  feedback.setAttribute('role', 'status');
  error.setAttribute('role', 'alert');
  ui.dialog.classList.add('expense-claims');
  ui.body.append(node('style', styles), error, feedback, screen);
  ui.cancel.textContent = 'Close';
  ui.heading.tabIndex = -1;
  let period = today().slice(0, 7);
  const page = (heading: string) => {
    ui.heading.textContent = heading;
    screen.replaceChildren();
    ui.body.scrollTop = 0;
    ui.heading.focus();
  };
  const run = async (message: string, task: () => Promise<void>) => {
    if (screen.disabled || !ui.alive()) return;
    screen.disabled = true;
    error.textContent = '';
    feedback.textContent = message;
    try {
      await task();
    } catch (cause) {
      if (!ui.alive()) return;
      error.textContent = classifyRpcError(cause).copy;
      ui.body.scrollTop = 0;
    } finally {
      feedback.textContent = '';
      screen.disabled = false;
    }
  };
  const load = (month = period) => run('Loading reimbursements…', async () => {
    const result = await rpc.overview({ period: month });
    if (!ui.alive()) return;
    period = result.period;
    overview(result);
  });
  const overview = (data: ExpenseClaimsOverview) => {
    page('Reimbursements');
    const month = field('Expense month', 'month', period);
    screen.append(month.label, button('Show month', () => void load(month.input.value)));
    const balances = new Map<string, bigint>();
    for (const claim of data.claims) {
      if (claim.status !== 'submitted') continue;
      balances.set(claim.currency, (balances.get(claim.currency) ?? 0n) + BigInt(claim.total_minor - claim.paid_minor));
    }
    screen.append(node('h3', 'Outstanding across all months'),
      node('strong', Array.from(balances, ([code, sum]) => money(sum, code)).join(' · ') || 'No outstanding payments'));
    const claims = (title: string, open: boolean) => {
      const rows = data.claims.filter(c => (c.status === 'draft' || c.status === 'submitted') === open);
      if (!rows.length) return;
      screen.append(node('h3', title));
      for (const claim of rows) {
        const amount = claim.status === 'submitted' ? money(claim.total_minor - claim.paid_minor, claim.currency) + ' due'
          : money(claim.total_minor, claim.currency);
        screen.append(button([claim.payer, claim.purpose, claim.period, state(claim), amount].join(' · '),
          () => void run('Opening claim…', async () => detail(await rpc.read({ id: claim.id }))), 'claim'));
      }
    };
    screen.append(node('h3', 'Purchases in ' + period));
    if (data.purchase_issue) {
      screen.append(node('p', data.purchase_issue));
    } else {
      screen.append(node('p', data.available.length + ' available · ' + data.reserved + ' claimed · ' + data.needs_review + ' need review'));
      if (data.needs_review) screen.append(node('p', 'Review expenses and resolve receipt matches in Expense Ledger first.'));
      if (data.available.length) screen.append(button('New claim', () => draft(data), 'primary'));
      else if (!data.reserved) screen.append(node('p', 'Choose another month or add reviewed purchases in Expense Ledger.'));
    }
    claims('Open claims', true);
    claims('Paid and void in ' + period, false);
  };

  const draft = (data: ExpenseClaimsOverview) => {
    page('New claim');
    error.textContent = '';
    const payer = field('Who owes you?'), purpose = field('Purpose');
    const choices = node('div', '', 'choices'), total = node('p'), files = node('label', '', 'purchase');
    total.setAttribute('role', 'status');
    const attach = node('input'), note = node('span');
    attach.type = 'checkbox';
    files.append(attach, note);
    const rows = data.available.map(item => {
      const label = node('label', '', 'purchase'), box = node('input');
      box.type = 'checkbox';
      const name = node('span', item.merchant + ' · ' + money(item.amount_minor, item.currency));
      name.append(node('small', [item.date, item.category, item.filename].filter(Boolean).join(' · ')));
      label.append(box, name);
      choices.append(label);
      return { item, box };
    });
    const selected = () => rows.filter(row => row.box.checked).map(row => row.item);
    // An unchanged retry after a lost response must find the original draft.
    let request = crypto.randomUUID();
    const save = button('Save draft', () => void run('Checking purchases and saving…', async () => {
      detail(await rpc.create({ request_id: request, period, payer: payer.input.value.trim(), purpose: purpose.input.value.trim(),
        tokens: selected().map(item => item.token), include_receipts: attach.checked }));
    }), 'primary');
    const update = () => {
      request = crypto.randomUUID();
      const chosen = selected(), code = chosen[0]?.currency;
      for (const { box, item } of rows) box.disabled = !box.checked && (!!code && item.currency !== code || chosen.length >= 100);
      const count = chosen.filter(item => item.filename).length;
      if (!count) attach.checked = false;
      files.hidden = !count;
      note.textContent = 'Include ' + count + ' original receipt file' + (count === 1 ? '' : 's') + ' in the ZIP (32 MiB total limit)';
      const sum = chosen.reduce((acc, item) => acc + BigInt(item.amount_minor), 0n);
      total.textContent = code ? chosen.length + ' selected · ' + money(sum, code) : 'Choose at least one purchase.';
      save.disabled = !chosen.length || !payer.input.value.trim() || !purpose.input.value.trim();
    };
    for (const el of [payer.input, purpose.input, choices, attach]) el.addEventListener('input', update);
    update();
    screen.append(button('Back to claims', () => void load()), payer.label, purpose.label,
      node('h3', 'Reviewed purchases in ' + period), node('p', 'Choose up to 100 in one currency. Saving reserves them for this claim.'),
      choices, total, files, save);
  };

  const download = (claim: ExpenseClaim, packet: boolean) => run('Preparing download…', async () => {
    let bytes: Uint8Array;
    try { bytes = packet ? await claimPacket(claim, rpc.file, ui.signal) : claimCsv(claim); }
    catch {
      throw new Error('A receipt changed or could not be read. Check the originals or download just the CSV.');
    }
    if (!ui.alive()) return;
    const link = node('a');
    link.download = fileNameOf('claim', [claim.period, claim.payer], packet ? 'zip' : 'csv');
    link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: packet ? 'application/zip' : 'text/csv;charset=utf-8' }));
    try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
  });

  const detail = (claim: ExpenseClaim) => {
    if (!ui.alive()) return;
    page(claim.purpose);
    const { id, revision, currency, paid_minor, total_minor, status } = claim;
    const balance = total_minor - paid_minor;
    const amounts = (minor: number) => money(minor, currency);
    let last: ExpenseClaimChange | undefined;
    const change = (action: ExpenseClaimAction) => run('Saving…', async () => {
      const next = { ...action, id, revision, request_id: last?.request_id ?? crypto.randomUUID() };
      if (last && JSON.stringify(last) !== JSON.stringify(next)) next.request_id = crypto.randomUUID();
      last = next;
      detail(await rpc.change(next));
    });
    const confirm = (name: string, message: string, action: 'undo_repayment' | 'void') => {
      const area = node('div');
      const start = button(name, () => {
        const cancel = button('Cancel', () => { area.replaceChildren(start); start.focus(); });
        area.replaceChildren(node('p', message), button('Confirm', () => void change({ action })), cancel);
        cancel.focus();
      });
      area.append(start);
      return area;
    };
    screen.append(button('Back to claims', () => void load()), node('h3', claim.payer),
      node('p', [claim.period, state(claim), claim.submitted_on && 'Submitted ' + claim.submitted_on].filter(Boolean).join(' · ')),
      node('strong', 'Total ' + amounts(total_minor)));
    if (status === 'submitted' || status === 'paid') {
      screen.append(node('p', 'Paid ' + amounts(paid_minor) + ' · Outstanding ' + amounts(balance)));
    }
    const count = claim.lines.filter(line => line.receipt).length;
    const items = node('details');
    items.append(node('summary', counted(claim.count, 'purchase') + ' · ' + counted(count, 'receipt') + ' in packet'));
    for (const line of claim.lines) items.append(node('p', [line.date, line.merchant, line.category,
      amounts(line.amount_minor), line.receipt?.filename].filter(Boolean).join(' · '), 'purchase'));
    screen.append(items);
    if (status === 'void') {
      screen.append(node('p', 'The purchases were released when this claim was voided.'));
      return;
    }
    screen.append(button('Download claim packet', () => void download(claim, true)), button('CSV only', () => void download(claim, false)));
    if (status === 'draft') {
      const sent = field('Submission date', 'date', today());
      screen.append(node('h3', 'After you submit'), node('p', 'Send the packet yourself. Marking it submitted only updates your ledger.'),
        sent.label, button('Mark submitted', () => void change({ action: 'submit', submitted_on: sent.input.value }), 'primary'));
    }
    if (status === 'submitted') {
      const amount = field('Amount received (' + currency + ')'), date = field('Payment date', 'date', today());
      amount.input.inputMode = 'decimal';
      amount.input.placeholder = claimAmount(balance, currency);
      const reference = field('Payment reference (optional)');
      const record = button('Record repayment', () => void change({ action: 'repay',
        amount: amount.input.value.trim(), paid_on: date.input.value, reference: reference.input.value.trim() }), 'primary');
      record.disabled = true;
      amount.input.addEventListener('input', () => { record.disabled = !amount.input.value.trim(); });
      screen.append(node('h3', 'Record money you received'), amount.label, date.label, reference.label, record);
    }
    if (claim.repayments.length) {
      screen.append(node('h3', 'Repayments'));
      for (const payment of claim.repayments) screen.append(node('p',
        [payment.paid_on, amounts(payment.amount_minor), payment.reference].filter(Boolean).join(' · ')));
      screen.append(confirm('Undo last repayment', 'Remove the last payment from this ledger and restore its balance?', 'undo_repayment'));
    } else {
      screen.append(confirm('Void claim', 'Release these purchases for a new claim? The void claim stays in your history.', 'void'));
    }
  };

  screen.append(button('Retry', () => void load()));
  ui.show();
  void load();
}
