import type { AiAccountCaller, AiScheduleImpact, AiScheduleTarget } from '@recued/contracts';

const sourceNames = {
  slot_1: 'Slot 1', slot_2: 'Slot 2', free_pool: 'Free pool', account_pool: 'Connected pool', automatic: 'Automatic',
};
export class AiChangeCancelled extends Error {}

async function read(call: AiAccountCaller, target: AiScheduleTarget) {
  try {
    const { schedule_impact } = await call({ action: 'schedule_impact', target });
    if (Array.isArray(schedule_impact)) return schedule_impact;
  } catch { /* Keep the owner's choice available with an explicit warning. */ }
  return undefined;
}

function describe(host: HTMLElement, rows: AiScheduleImpact[] | undefined, removal?: AiScheduleTarget) {
  const doc = host.ownerDocument;
  host.replaceChildren();
  if (!rows) {
    host.textContent = 'Could not check scheduled prompts. Some may fail or use another account after this change.';
    return;
  }
  if (!rows.length) {
    host.textContent = 'No scheduled prompts use this source.';
    return;
  }
  const heading = doc.createElement('strong');
  heading.textContent = rows.length === 1 ? '1 scheduled prompt may be affected' : rows.length + ' scheduled prompts may be affected';
  const list = doc.createElement('ul');
  let flexible = false;
  for (const row of rows) {
    const item = doc.createElement('li'), label = doc.createElement('span');
    const route = row.route;
    const via = row.inherited === 'conversation' ? 'Conversation' : row.inherited === 'default' ? 'Chat default' : '';
    label.textContent = [via, sourceNames[route], row.enabled ? '' : 'Off'].filter(Boolean).join(' · ');
    item.append(row.title, label);
    if (route !== 'slot_1' && route !== 'slot_2') flexible = true;
    list.appendChild(item);
  }
  host.append(heading, list);
  if (removal && rows.some(row => (row.route === 'slot_1' || row.route === 'slot_2')
    && (row.inherited !== 'default' || removal.kind === 'account'))) {
    host.append('Runs that need the affected slot will fail until you set it up again. ');
  }
  if (flexible) host.append('Pools and automatic routing can use other eligible models. ');
  if (removal?.kind === 'slot' && rows.some(row => row.inherited === 'default' && row.route === removal.key)) {
    host.append('Chat default may switch to another account if you clear this slot.');
  }
}

/** Add the check to an existing confirmation. Each reply owns only the DOM
 * created for its own prompt, even if another account is opened meanwhile. */
export function appendScheduleImpact(
  call: AiAccountCaller, target: AiScheduleTarget, parent: HTMLElement, confirm: HTMLButtonElement,
) {
  const host = parent.ownerDocument.createElement('div');
  host.className = 'rq-ai-impact';
  host.setAttribute('role', 'status');
  host.textContent = 'Checking scheduled prompts…';
  parent.appendChild(host);
  confirm.disabled = true;
  void read(call, target).then(rows => {
    describe(host, rows, target);
    confirm.disabled = false;
  });
}

/** Saves normally take one click. Only ask for confirmation when a routing
 * change could affect a schedule or the check is unavailable. */
export function createAiScheduleReview(doc: Document) {
  let closed = false;
  let cancel: (() => void) | undefined;
  const review = async (call: AiAccountCaller, target: AiScheduleTarget, title: string, message: string) => {
    const rows = await read(call, target);
    if (closed || cancel) throw new AiChangeCancelled();
    if (rows?.length === 0) return;
    await new Promise<void>((resolve, reject) => {
      const dialog = doc.createElement('dialog');
      dialog.className = 'rq-ai-review';
      dialog.setAttribute('aria-label', title);
      const heading = doc.createElement('h3'), explanation = doc.createElement('p');
      heading.textContent = title;
      explanation.textContent = message;
      const details = doc.createElement('div');
      details.className = 'rq-ai-impact';
      describe(details, rows);
      const actions = doc.createElement('div');
      const back = doc.createElement('button'), apply = doc.createElement('button');
      actions.className = 'rq-ai-review-actions';
      back.className = 'rx-btn rx-btn-outline';
      apply.className = 'rx-btn rx-btn-primary';
      back.type = apply.type = 'button';
      back.textContent = 'Cancel';
      back.autofocus = true;
      apply.textContent = 'Apply change';
      actions.append(back, apply);
      dialog.append(heading, explanation, details, actions);
      const finish = (accepted: boolean) => {
        cancel = undefined;
        dialog.close();
        dialog.remove();
        if (accepted) resolve();
        else reject(new AiChangeCancelled());
      };
      cancel = () => finish(false);
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
      back.addEventListener('click', cancel);
      apply.addEventListener('click', () => finish(true));
      doc.body.appendChild(dialog);
      dialog.showModal();
    });
  };
  return { review, dispose() { closed = true; cancel?.(); } };
}
