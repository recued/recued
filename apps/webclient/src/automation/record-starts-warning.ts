/** D-410 ruling 17, part 4c's second step — before a change lets an AI automation's records start one of the owner's
 *  recipes, Recued names it (spec §6.1). Beside each recipe that acts without asking, it offers to make it ask first,
 *  and does it for the owner, turning its Always allow off as Contracts does. Then Continue, or Cancel, which leaves
 *  everything as it was.
 *
 *  It wraps the connection, as the webhook door notices do, so every screen that makes such a change is covered
 *  whichever one it is: a dish made or switched over, a dish or rule switched on, a rule added or changed (by hand,
 *  or by a rehearsal's reviewed activation), an Always allow turned on (from Contracts, or as an ask's answer), a
 *  recipe written (saved in the Kitchen, a reviewed release activated, installed from Discover, a pack installed from
 *  Packs or with a recipe from Discover, or a reviewed dependency update applied from Packs: its rules follow its new
 *  triggers, and its new steps can make other records). Before the change goes, the server previews it
 *  (`ai_automation.record_starts.preview`); a change
 *  that adds nothing goes at once, and one the server cannot read is said so, never taken as none. A server without the
 *  preview keeps no AI automation that could make a record, so its changes go at once. Cancel ends the call as a
 *  caller's own abort (`aborted`): a screen that words errors says "Cancelled."; the Automation page, the switch-on
 *  form, an ask's card (Approvals) and its row in the attention tray, the rehearsal panel, the Kitchen's editor and
 *  its release panel, Discover's recipe install (and the packs its dependencies dialog installs first), and Packs'
 *  install and dependency update say nothing, since nothing failed; each stays as it was.
 *
 *  D-432 — the same dialog says what a change would put in the way of another automation (`dishes.conflicts`): one that
 *  switches an automation on, or changes what starts it or what it does. A server that cannot say has nothing to add.
 *
 *  Spec: D-410 §6.1, §12 (part 4c); D-432 §6. */
import {
  AI_AUTOMATION_RECORD_START_CHANGES,
  RpcError,
  TRIGGER_PREAPPROVAL_OPTION_ID,
  aiAutomationRecordStartsWarning,
  type AiAutomationRecordStartsPreview,
  type AiAutomationRecordStartsWarning,
  type AutomationConflicts,
  type DishConflictsResponse,
} from '@recued/contracts';

import { serverLacksMethod } from '../shell/rpc-error-copy.js';

/** The changes that can let an automation's records start a recipe: the rpcs the warning stands in front of. */
const RECORD_START_RPCS: ReadonlySet<string> = new Set(AI_AUTOMATION_RECORD_START_CHANGES);

const fields = (request: unknown): Readonly<Record<string, unknown>> =>
  request !== null && typeof request === 'object' && !Array.isArray(request) ? request as Record<string, unknown> : {};

/** Whether a request can add anything at all, so the rest go without a round trip: a dish or rule switched off, a
 *  rename, or an automation switched back to today's rules (its AI is handed no more mail, so it makes no records)
 *  moves no rule and opens no kind of record. A rule moved to another dish can: from one that is off, or out of the
 *  automation's own. A rehearsal of a schedule or a timer runs on the clock; an ask answered any way but "Always allow
 *  for this trigger" turns nothing on. The server decides the rest. */
export const mayGainRecordStarts = (method: string, request: unknown): boolean => {
  const body = fields(request);
  switch (method) {
    case 'dishes.update':
      return body.enabled === true || body.config_overlay !== undefined || body.group_id !== undefined
        || (body.ai_automation !== undefined && fields(body.ai_automation).switched_over !== false);
    case 'triggers.create': return body.enabled !== false;
    case 'triggers.update':
      return body.enabled === true || body.pattern !== undefined || body.on !== undefined || body.dish_id !== undefined;
    case 'automation.rehearsal.activate': return fields(body.target).kind === 'trigger';
    case 'notification.submitAnswer': return body.option_id === TRIGGER_PREAPPROVAL_OPTION_ID;
    default: return RECORD_START_RPCS.has(method);
  }
};

/** D-432 — whether a request can put one automation in the way of another: it switches one on, or changes what starts
 *  one, its settings, its accounts or its AI. The server decides the rest. */
export const mayMeetAnother = (method: string, request: unknown): boolean => {
  const body = fields(request);
  const names = (...keys: readonly string[]): boolean => keys.some((key) => body[key] !== undefined);
  switch (method) {
    case 'dishes.create': case 'triggers.create': case 'schedules.create': return body.enabled !== false;
    case 'dishes.update': return body.enabled === true || names('config_overlay', 'group_id', 'connections', 'ai_automation');
    case 'triggers.update': return body.enabled === true || names('pattern', 'on', 'where', 'dish_id');
    case 'schedules.update': return body.enabled === true || names('dish_id');
    case 'auto_run.update': return body.enabled === true;
    case 'automation.rehearsal.activate': return true;
    default: return false;
  }
};

/** What the change would put in the way of others, as the dialog says it. */
export const conflictsWarning = (automations: readonly AutomationConflicts[]): AiAutomationRecordStartsWarning => ({
  title: 'It can get in the way of another automation',
  intro: 'You can go on. To keep them apart, change one of them first, or switch one off.',
  blocks: automations.map((automation, at) => ({
    key: `conflicts_${automation.dish_id ?? `new_${String(at)}`}`,
    head: `“${automation.name}” and your other automations`,
    // Two of its steps can say the same of one automation.
    lines: [...new Set(automation.conflicts.map(({ text }) => text))].map((text, line) => ({ key: `conflict_${String(line)}`, text })),
  })),
});

const messageOf = (error: unknown): string =>
  error instanceof Error && error.message !== '' ? error.message : 'Something failed on the server.';

export const RECORD_STARTS_WARNING_ATTR = 'data-recued-record-starts-warning';
export const RECORD_STARTS_LINE_ATTR = 'data-recued-record-starts-line';
export const RECORD_STARTS_ASK_FIRST_ATTR = 'data-recued-record-starts-ask-first';
export const RECORD_STARTS_ACTION_ATTR = 'data-recued-record-starts-action';
export const RECORD_STARTS_ERROR_ATTR = 'data-recued-record-starts-error';

const STYLES = `
.record-starts-warning { width:min(40rem,calc(100% - 24px)); max-height:calc(100dvh - 24px); padding:0; overflow:hidden;
  color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:12px; }
.record-starts-warning[open] { display:flex; flex-direction:column; }
.record-starts-warning::backdrop { background:#0006; }
.record-starts-warning header, .record-starts-warning footer { flex:none; padding:12px 16px; }
.record-starts-warning header { border-bottom:1px solid var(--border); }
.record-starts-warning header h2 { margin:0; font-size:1.05rem; }
.record-starts-warning footer { border-top:1px solid var(--border); display:flex; flex-wrap:wrap; gap:8px;
  justify-content:flex-end; }
.record-starts-warning .record-starts-body { flex:1 1 auto; min-height:0; overflow:auto; padding:12px 16px;
  overflow-wrap:anywhere; }
.record-starts-warning section + section { margin-top:12px; }
.record-starts-warning h3 { margin:0 0 6px; font-size:0.95rem; }
.record-starts-warning ul { margin:0; padding-left:18px; }
.record-starts-warning li + li { margin-top:8px; }
.record-starts-warning li p { margin:0; }
.record-starts-warning fieldset { margin:6px 0 0; padding:0; border:0; display:flex; flex-wrap:wrap; gap:4px 16px; }
.record-starts-warning fieldset label { display:inline-flex; align-items:center; gap:6px; min-height:44px; }
.record-starts-warning .record-starts-note { margin:12px 0 0; color:var(--fg-muted, var(--fg)); }
.record-starts-warning [${RECORD_STARTS_ERROR_ATTR}] { margin:12px 0 0; color:var(--danger); }
.record-starts-warning footer button { min-height:44px; padding:8px 16px;
  border:1px solid var(--border-strong, var(--border)); border-radius:4px; font:inherit; font-size:13px;
  font-weight:500; background:var(--bg); color:var(--fg); cursor:pointer; }
.record-starts-warning footer button:hover:not(:disabled) { background:var(--surface-sunk); }
.record-starts-warning footer button[${RECORD_STARTS_ACTION_ATTR}="continue"] { background:var(--accent);
  color:var(--on-accent); border-color:var(--accent); }
.record-starts-warning footer button[${RECORD_STARTS_ACTION_ATTR}="continue"]:hover:not(:disabled) {
  background:var(--accent-dim, var(--accent)); }
.record-starts-warning footer button:disabled { cursor:not-allowed; opacity:0.5; }
`;

/** Shows the warning, and settles once the owner has chosen: true to go on (each recipe they chose to make ask first
 *  is turned so first, through `revoke`), false to leave everything as it was. A recipe that cannot be turned so
 *  keeps the dialog open, saying why: nothing goes on that the owner chose to stop. The question before the owner's own
 *  recipe is replaced opens it too, with its own word to go on, or two (`shell/replace-own-recipes.ts`): `other` is told
 *  when it is the one chosen. */
export const openRecordStartsWarning = (
  doc: Document,
  warning: AiAutomationRecordStartsWarning,
  revoke: (preapproval_id: string) => Promise<unknown>,
  goOn = 'Continue',
  other?: { readonly words: string; readonly chosen: () => void },
): Promise<boolean> => new Promise((settle) => {
  const dialog = doc.createElement('dialog');
  dialog.className = 'record-starts-warning';
  dialog.setAttribute(RECORD_STARTS_WARNING_ATTR, '');
  dialog.setAttribute('aria-labelledby', 'record-starts-warning-title');
  const style = doc.createElement('style');
  style.textContent = STYLES;
  const header = doc.createElement('header');
  const title = doc.createElement('h2');
  title.id = 'record-starts-warning-title';
  title.tabIndex = -1;
  title.textContent = warning.title;
  header.append(title);
  const body = doc.createElement('div');
  body.className = 'record-starts-body';
  const intro = doc.createElement('p');
  intro.textContent = warning.intro;
  body.append(intro);
  const choices: Array<{ readonly ids: readonly string[]; readonly ask: HTMLInputElement }> = [];
  for (const block of warning.blocks) {
    const section = doc.createElement('section');
    const head = doc.createElement('h3');
    head.textContent = block.head;
    const list = doc.createElement('ul');
    for (const line of block.lines) {
      const item = doc.createElement('li');
      item.setAttribute(RECORD_STARTS_LINE_ATTR, line.key);
      const words = doc.createElement('p');
      words.textContent = line.text;
      item.append(words);
      if (line.ask_first !== undefined) {
        // Both choices named, the owner's own setting first and chosen: an offer, never a default that changes it.
        const set = doc.createElement('fieldset');
        set.setAttribute(RECORD_STARTS_ASK_FIRST_ATTR, line.ask_first.trigger_id);
        set.setAttribute('aria-label', `What “${line.ask_first.name}” does with them`);
        const name = `record-starts-${block.key}-${line.ask_first.trigger_id}`;
        const option = (value: 'keep' | 'ask', words: string, checked: boolean): HTMLInputElement => {
          const label = doc.createElement('label');
          const input = doc.createElement('input');
          input.type = 'radio';
          input.name = name;
          input.value = value;
          input.checked = checked;
          label.append(input, doc.createTextNode(words));
          set.append(label);
          return input;
        };
        option('keep', line.ask_first.keep, true);
        choices.push({ ids: line.ask_first.preapproval_ids, ask: option('ask', line.ask_first.ask, false) });
        item.append(set);
      }
      list.append(item);
    }
    section.append(head, list);
    body.append(section);
  }
  if (warning.ask_first_note !== undefined) {
    const note = doc.createElement('p');
    note.className = 'record-starts-note';
    note.textContent = warning.ask_first_note;
    body.append(note);
  }
  const error = doc.createElement('p');
  error.setAttribute(RECORD_STARTS_ERROR_ATTR, '');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  body.append(error);
  const footer = doc.createElement('footer');
  const button = (action: 'cancel' | 'other' | 'continue', words: string): HTMLButtonElement => {
    const each = doc.createElement('button');
    each.type = 'button';
    // The app's button look, carried here too: a screen that makes such a change may not load the shared styles.
    each.className = action === 'continue' ? 'rx-btn rx-btn-primary' : 'rx-btn rx-btn-secondary';
    each.setAttribute(RECORD_STARTS_ACTION_ATTR, action);
    each.textContent = words;
    footer.append(each);
    return each;
  };
  const cancel = button('cancel', 'Cancel');
  if (other !== undefined) {
    button('other', other.words).addEventListener('click', () => {
      other.chosen();
      close(true);
    });
  }
  const go = button('continue', goOn);
  dialog.append(style, header, body, footer);
  let busy = false;
  const close = (answer: boolean): void => {
    dialog.close();
    dialog.remove();
    settle(answer);
  };
  cancel.addEventListener('click', () => { if (!busy) close(false); });
  // Esc is Cancel, but not while a recipe is being turned to ask first.
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!busy) close(false);
  });
  // Only here: a dialog under this one that listens for Esc would keep the browser from closing this.
  dialog.addEventListener('keydown', (event) => { if (event.key === 'Escape') event.stopPropagation(); });
  go.addEventListener('click', () => {
    if (busy) return;
    const ids = choices.filter((choice) => choice.ask.checked).flatMap((choice) => choice.ids);
    busy = true;
    go.disabled = true;
    cancel.disabled = true;
    error.hidden = true;
    void (async () => {
      try {
        for (const id of ids) await revoke(id);
      } catch (cause) {
        busy = false;
        go.disabled = false;
        cancel.disabled = false;
        error.textContent = `Recued could not turn its Always allow off, so nothing went on: ${messageOf(cause)}`;
        error.hidden = false;
        return;
      }
      close(true);
    })();
  });
  doc.body.append(dialog);
  dialog.showModal();
  title.focus({ preventScroll: true });
});

/** A preview as the server answers it; anything else is one Recued could not read. */
const previewOf = (answer: unknown): AiAutomationRecordStartsPreview | 'unreadable' =>
  answer !== null && typeof answer === 'object' && Array.isArray((answer as { automations?: unknown }).automations)
    ? answer as AiAutomationRecordStartsPreview : 'unreadable';

/** The connection, with the warning in front of every change that can let an automation's records start a recipe, or put
 *  one automation in the way of another. `docOf` is read when a change is sent: with no document there is no one to show
 *  it to, and the change goes. */
export const withRecordStartsWarning = <C extends { readonly call: unknown }>(
  conn: C,
  docOf: () => Document | undefined,
  open: typeof openRecordStartsWarning = openRecordStartsWarning,
): C => {
  const call = conn.call as (method: string, ...rest: unknown[]) => Promise<unknown>;
  /** Undefined: nothing to warn of. */
  const startsOf = async (change: { readonly method: string; readonly request: unknown }): Promise<AiAutomationRecordStartsWarning | undefined> => {
    let preview: AiAutomationRecordStartsPreview | 'unreadable';
    try {
      preview = previewOf(await call('ai_automation.record_starts.preview', change));
    } catch (cause) {
      // A server without the preview (older, or without AI automations wired) keeps none to warn of.
      if (serverLacksMethod(cause)) return undefined;
      preview = 'unreadable';
    }
    return preview !== 'unreadable' && preview.automations.length === 0 ? undefined : aiAutomationRecordStartsWarning(preview);
  };
  const meetsOf = async (change: { readonly method: string; readonly request: unknown }): Promise<AiAutomationRecordStartsWarning | undefined> => {
    try {
      const { automations } = await call('dishes.conflicts', { change }) as DishConflictsResponse;
      return automations.length === 0 ? undefined : conflictsWarning(automations);
    } catch {
      // It helps and holds nothing back: an answer that cannot be had stops no change.
      return undefined;
    }
  };
  const warned = async (starts: boolean, meets: boolean, method: string, ...rest: unknown[]): Promise<unknown> => {
    const doc = docOf();
    if (doc === undefined) return call(method, ...rest);
    const change = { method, request: rest[0] ?? {} };
    const [first, second] = await Promise.all([starts ? startsOf(change) : undefined, meets ? meetsOf(change) : undefined]);
    if (first === undefined && second === undefined) return call(method, ...rest);
    const answer = await open(doc, first === undefined ? second! : { ...first, blocks: [...first.blocks, ...second?.blocks ?? []] },
      (id) => call('collection.contract.revokeTriggerPreapproval', { id }));
    if (!answer) throw new RpcError('aborted', 'Nothing was changed.', undefined, method);
    return call(method, ...rest);
  };
  const routed = (method: string, ...rest: unknown[]): Promise<unknown> => {
    const starts = RECORD_START_RPCS.has(method) && mayGainRecordStarts(method, rest[0]);
    const meets = mayMeetAnother(method, rest[0]);
    return starts || meets ? warned(starts, meets, method, ...rest) : call(method, ...rest);
  };
  return { ...conn, call: routed as C['call'] };
};
