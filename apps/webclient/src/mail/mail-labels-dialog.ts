import type { MailLabelCatalog, MailMessageLabelsChange, MailMessageStateResult, MailUserLabel } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

type LabelDelta = Pick<MailMessageLabelsChange, 'add_labels' | 'remove_labels'>;
type LabelEditResult = { saved: MailMessageStateResult } | { error: string };

export const openMailLabelsDialog = (opts: {
  doc: Document;
  signal: AbortSignal;
  initial: readonly string[];
  list(): Promise<MailLabelCatalog>;
  save(delta: LabelDelta): Promise<MailMessageStateResult>;
}): Promise<LabelEditResult | null> => {
  const { doc } = opts;
  const ui = createFilePickerDialog<LabelEditResult>(doc, 'Labels', opts.signal);
  const search = doc.createElement('input');
  search.type = 'search'; search.placeholder = 'Find a label'; search.setAttribute('aria-label', 'Find a label');
  search.hidden = true;
  const status = doc.createElement('p'); status.setAttribute('role', 'status');
  const choices = doc.createElement('div'); choices.className = 'file-options';
  const retry = doc.createElement('button'); retry.type = 'button'; retry.textContent = 'Retry labels'; retry.hidden = true;
  const save = doc.createElement('button'); save.type = 'button'; save.textContent = 'Save labels'; save.disabled = true;
  let labels: MailUserLabel[] = [];
  const selected = new Set(opts.initial);
  const initial = new Set(opts.initial);
  const delta = (): LabelDelta => ({
    add_labels: [...selected].filter(id => !initial.has(id)),
    remove_labels: [...initial].filter(id => !selected.has(id)),
  });
  const syncControls = () => {
    const { add_labels, remove_labels } = delta();
    const tooMany = add_labels.length > 100 || remove_labels.length > 100;
    status.textContent = tooMany ? 'Choose up to 100 labels to add and up to 100 to remove at a time.'
      : labels.length === 0 ? 'This mailbox has no custom Gmail labels.'
        : choices.childElementCount === 0 ? 'No labels match.' : '';
    status.hidden = !status.textContent;
    save.disabled = tooMany || add_labels.length + remove_labels.length === 0;
  };
  const renderChoices = () => {
    const query = search.value.trim().toLocaleLowerCase();
    const matches = labels.filter(label => label.name.toLocaleLowerCase().includes(query));
    choices.innerHTML = matches.map(label =>
      `<label><input type="checkbox" value="${e(label.id)}"${selected.has(label.id) ? ' checked' : ''}> <span>${e(label.name)}</span></label>`,
    ).join('');
    syncControls();
  };
  const load = async () => {
    if (!ui.alive()) return;
    const focusSearch = doc.activeElement === retry || doc.activeElement === ui.cancel;
    retry.hidden = true; status.hidden = false; status.textContent = 'Loading Gmail labels…';
    try {
      const result = await opts.list();
      if (!ui.alive()) return;
      labels = result.labels;
      renderChoices();
      search.hidden = labels.length === 0;
      if (focusSearch && !search.hidden) search.focus();
    } catch (cause) {
      if (!ui.alive()) return;
      status.textContent = humanizeRpcError(cause);
      retry.hidden = false;
      if (focusSearch) retry.focus();
    }
  };
  choices.addEventListener('change', event => {
    const input = event.target as HTMLInputElement;
    if (input.checked) selected.add(input.value);
    else selected.delete(input.value);
    syncControls();
  });
  search.addEventListener('input', renderChoices);
  retry.addEventListener('click', () => { void load(); });
  save.addEventListener('click', () => {
    if (save.disabled || !ui.alive()) return;
    save.disabled = ui.cancel.disabled = search.disabled = true;
    for (const input of choices.querySelectorAll('input')) input.disabled = true;
    status.hidden = false; status.textContent = 'Saving labels…';
    void opts.save(delta()).then(saved => ui.close({ saved }), cause => ui.close({ error: humanizeRpcError(cause) }));
  });

  ui.body.append(search, status, choices, retry);
  ui.show();
  ui.actions.append(save);
  void load();
  return ui.result;
};
