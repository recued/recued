/** D-420 §10 (Q2, amending D-402 §7.6) — "Always, for this recipe", asked on a contract's page before anyone has run it.
 *
 *  A recipe that changes something asks the owner the first time a contract's key runs it. Turned on for a person, that is a
 *  phone waiting at the counter, once per recipe. So the Recipes tab says how many would ask, in a bar that stays in view
 *  while the owner turns recipes on, and **Decide now** opens one question for all of them: each recipe with what it does,
 *  as its first run would have said, ticked to run without asking or left to ask the first time.
 *
 *  A yes names what was read (`review_id`): one that changed meanwhile refuses the whole answer, and the list is read
 *  again. What it gives is the ordinary "Always", listed under **Runs without asking** on the same page, where "Stop
 *  allowing" ends it. Closing the question changes nothing.
 *
 *  Shown only where the contract is its key's whole authority: an older key's recipes are not this page's to decide. A
 *  server from before it answers `unknown_method`, and the bar never shows. */

import { approvalAheadDoes, approvalAheadNotes, approvalsAheadBar, type ApprovalAhead, type ApprovalsAhead } from '@recued/contracts';

import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { CALLER_PREAPPROVAL_LIVE_REFRESH_MS } from './caller-preapproval-panel.js';

export interface ApprovalAheadCallers {
  /** `collection.contract.approvalsAhead`. */
  readonly list: (args: { contract_id: string }) => Promise<ApprovalsAhead>;
  /** `collection.contract.allowAhead`. */
  readonly allow: (args: { contract_id: string; recipes: ReadonlyArray<{ recipe_id: string; review_id: string }> }) => Promise<{ allowed: string[] }>;
}

export interface ApprovalAheadBarMount {
  /** The bar. Its page puts it straight under the list, in the same box: it stays in view only inside that box. */
  readonly root: HTMLElement;
  /** Read again: a recipe was just turned on or off. */
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  /** Whether an answer is on its way: the page keeps itself until it settles. */
  pending(): boolean;
  dispose(): void;
}

/** The kinds the bar reads again on, pinned against `WEBCLIENT_DEFAULT_SUBSCRIPTIONS` by its test. */
export const APPROVAL_AHEAD_BROADCAST_KINDS = ['contract.preapproval_changed'] as const;

export const APPROVAL_AHEAD_BAR_ATTR = 'data-recued-approval-ahead-bar';
export const APPROVAL_AHEAD_DECIDE_ATTR = 'data-recued-approval-ahead-decide';
export const APPROVAL_AHEAD_DIALOG_ATTR = 'data-recued-approval-ahead-dialog';
export const APPROVAL_AHEAD_RECIPE_ATTR = 'data-recued-approval-ahead-recipe';
export const APPROVAL_AHEAD_ALWAYS_ATTR = 'data-recued-approval-ahead-always';
export const APPROVAL_AHEAD_ERROR_ATTR = 'data-recued-approval-ahead-error';

/** What a server answers when there is nothing to decide on this page: it is from before this, it keeps no such permissions,
 *  or the contract has ended. */
const NOTHING_HERE: ReadonlySet<string | null> = new Set(['unknown_method', 'not_configured', 'not_found']);
const idsOf = (recipes: readonly ApprovalAhead[]): string => recipes.map((one) => one.recipe_id).join('\n');
/** The owner's words for a failure, without the method's name a server may put before them. */
const ownerWords = (error: unknown): string => classifyRpcError(error).copy.replace(/^collection\.contract\.\w+: /u, '');

export const mountApprovalAheadBar = (options: {
  readonly document: Document;
  readonly contractId: string;
  readonly callers: ApprovalAheadCallers;
  readonly subscribe?: BroadcastSubscriber['on'];
}): ApprovalAheadBarMount => {
  const { document: doc, contractId, callers } = options;
  const lifetime = new AbortController();
  const root = doc.createElement('div');
  root.setAttribute(APPROVAL_AHEAD_BAR_ATTR, '');
  root.hidden = true;
  // The words are read out as they change, and hold the focus once nothing is left to decide.
  const words = doc.createElement('p');
  words.setAttribute('role', 'status');
  words.tabIndex = -1;
  const decide = doc.createElement('button');
  decide.type = 'button';
  decide.setAttribute(APPROVAL_AHEAD_DECIDE_ATTR, '');
  root.append(words, decide);

  let ahead: ApprovalsAhead | undefined;
  let failed: string | null = null;
  /** What the last answer did, and the recipes it left: said for as long as those are the ones left. */
  let note: { readonly text: string; readonly left: string } | null = null;
  let busy = false;
  let disposed = false;
  let generation = 0;
  let loading: Promise<void> = Promise.resolve();
  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  const stopListening = (options.subscribe === undefined ? [] : APPROVAL_AHEAD_BROADCAST_KINDS.map((kind) =>
    options.subscribe!(kind, (event) => {
      if (event.holder !== 'caller' || disposed || liveTimer !== undefined) return;
      liveTimer = setTimeout(() => {
        liveTimer = undefined;
        if (!disposed) void refresh();
      }, CALLER_PREAPPROVAL_LIVE_REFRESH_MS);
    })));

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const stop of stopListening.splice(0)) stop();
    if (liveTimer !== undefined) clearTimeout(liveTimer);
    lifetime.abort();
    root.remove();
  };

  const render = (): void => {
    const recipes = ahead?.recipes ?? [];
    const asks = failed !== null ? `Recued could not read which recipes ask you first: ${failed}`
      : recipes.length > 0 ? approvalsAheadBar(ahead!.name, recipes) : null;
    const said = [note?.text, asks].filter((line) => typeof line === 'string').join(' ');
    const focused = doc.activeElement === decide;
    if (words.textContent !== said) words.textContent = said;
    decide.textContent = failed !== null ? 'Try again' : 'Decide now';
    decide.hidden = asks === null;
    root.hidden = said === '';
    if (focused && decide.hidden && !root.hidden) words.focus({ preventScroll: true });
  };

  function refresh(): Promise<void> {
    const mine = (generation += 1);
    loading = (async () => {
      try {
        const read = await callers.list({ contract_id: contractId });
        if (disposed || mine !== generation) return;
        ahead = read;
        failed = null;
        if (note !== null && note.left !== idsOf(read.recipes)) note = null;
      } catch (error) {
        if (disposed || mine !== generation) return;
        const { code, suppressible } = classifyRpcError(error);
        if (suppressible) return;
        ahead = undefined;
        note = null;
        failed = NOTHING_HERE.has(code) ? null : ownerWords(error);
      }
      render();
    })();
    return loading;
  }

  /** The question: what each does, ticked or not, and the two answers. A single recipe has nothing to tick. */
  const ask = async (): Promise<void> => {
    if (ahead === undefined || ahead.recipes.length === 0) return;
    let { name, recipes } = ahead;
    const left = new Set<string>();
    const chosen = (): ApprovalAhead[] => recipes.filter((one) => !left.has(one.recipe_id));
    const ui = createFilePickerDialog<{ readonly text: string; readonly left: string }>(doc, '', lifetime.signal);
    ui.dialog.setAttribute(APPROVAL_AHEAD_DIALOG_ATTR, '');
    const intro = doc.createElement('p');
    const problem = doc.createElement('p');
    problem.setAttribute('role', 'alert');
    problem.setAttribute(APPROVAL_AHEAD_ERROR_ATTR, '');
    const list = doc.createElement('ul');
    const always = doc.createElement('button');
    always.type = 'button';
    always.setAttribute(APPROVAL_AHEAD_ALWAYS_ATTR, '');
    ui.cancel.textContent = 'Ask me the first time';
    ui.body.append(intro, problem, list);
    ui.actions.append(always);

    const paint = (): void => {
      const ticked = chosen().length;
      always.textContent = busy ? 'Working…' : recipes.length === 1 || ticked === 1 ? 'Always, for this recipe'
        : ticked === 0 ? 'Always, for these recipes' : `Always, for these ${String(ticked)} recipes`;
      always.disabled = busy || ticked === 0;
      ui.cancel.disabled = busy;
      for (const box of list.querySelectorAll('input')) box.disabled = busy;
    };
    const row = ({ recipe_id, question }: ApprovalAhead, at: number): HTMLElement => {
      const item = doc.createElement('li');
      item.setAttribute(APPROVAL_AHEAD_RECIPE_ATTR, recipe_id);
      const does = doc.createElement('div');
      does.id = `recued-approval-ahead-${String(at)}`;
      for (const line of [approvalAheadDoes(question), ...approvalAheadNotes(question)]) {
        if (line === '') continue;
        const text = doc.createElement('p');
        text.textContent = line;
        does.append(text);
      }
      if (recipes.length > 1) {
        const label = doc.createElement('label');
        const box = doc.createElement('input');
        box.type = 'checkbox';
        box.checked = !left.has(recipe_id);
        box.setAttribute('aria-describedby', does.id);
        const title = doc.createElement('strong');
        title.textContent = question.recipe_name;
        // A tick alone does not say what leaving it out means, so each says which of the two it is.
        const state = doc.createElement('span');
        const say = (): void => { state.textContent = box.checked ? 'Runs without asking' : 'Asks you the first time'; };
        say();
        box.addEventListener('change', () => {
          if (box.checked) left.delete(recipe_id); else left.add(recipe_id);
          say();
          paint();
        });
        label.append(box, title, state);
        item.append(label);
      }
      item.append(does);
      return item;
    };
    const draw = (): void => {
      const one = recipes.length === 1;
      if (one) left.clear();
      const title = one ? `Let ${name} run “${recipes[0]!.question.recipe_name}” without asking you?` : `Let ${name} run these without asking you?`;
      ui.heading.textContent = title;
      ui.dialog.setAttribute('aria-label', title);
      intro.textContent = one ? 'It then runs every time without asking you, until you stop allowing it.'
        : 'A ticked recipe runs every time without asking you, until you stop allowing it. One you leave out asks you the first time.';
      list.replaceChildren(...recipes.map(row));
      paint();
    };
    const send = async (): Promise<void> => {
      const allowed = chosen();
      if (busy || allowed.length === 0) return;
      busy = true;
      problem.textContent = '';
      paint();
      try {
        await callers.allow({ contract_id: contractId, recipes: allowed.map(({ recipe_id, review_id }) => ({ recipe_id, review_id })) });
        busy = false;
        ui.close({
          text: allowed.length === 1
            ? `From now on ${name} runs “${allowed[0]!.question.recipe_name}” without asking you. You can stop that under “Runs without asking”.`
            : `From now on ${name} runs ${String(allowed.length)} recipes without asking you. You can stop that for each under “Runs without asking”.`,
          left: idsOf(recipes.filter((one) => left.has(one.recipe_id))),
        });
      } catch (error) {
        // Nothing was allowed. When one changed meanwhile, the list is read again before anything is said, so what is
        // shown under the words is what they mean.
        const stale = classifyRpcError(error).code === 'review_stale';
        if (stale) await refresh();
        busy = false;
        if (disposed || !ui.alive()) return;
        if (stale) {
          if (ahead === undefined || ahead.recipes.length === 0) { ui.close(); return; }
          ({ name, recipes } = ahead);
          draw();
        } else paint();
        problem.textContent = ownerWords(error);
        problem.scrollIntoView({ block: 'nearest' });
        if (!always.disabled) always.focus({ preventScroll: true });
      }
    };
    always.addEventListener('click', () => { void send(); });
    draw();
    ui.show();
    const answer = await ui.result;
    if (answer === null || disposed) return;
    note = answer;
    await refresh();
  };

  decide.addEventListener('click', () => { void (failed !== null ? refresh() : ask()); });
  void refresh();

  return {
    root,
    refresh: () => (disposed ? Promise.resolve() : refresh()),
    whenLoaded: () => loading,
    pending: () => busy,
    dispose,
  };
};

/** Self-scoped CSS for the page's one `<style>`. The question is a dialog on the page's body, outside the route. */
export const APPROVAL_AHEAD_STYLES = `
[${APPROVAL_AHEAD_BAR_ATTR}] {
  position: sticky; bottom: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px;
  margin-top: 16px; padding-block: 10px; border-top: 1px solid var(--border); background: var(--surface);
}
[${APPROVAL_AHEAD_BAR_ATTR}][hidden], [${APPROVAL_AHEAD_BAR_ATTR}] [hidden] { display: none; }
[${APPROVAL_AHEAD_BAR_ATTR}] p { flex: 1 1 220px; margin: 0; font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
[${APPROVAL_AHEAD_BAR_ATTR}] button, dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] button[${APPROVAL_AHEAD_ALWAYS_ATTR}] {
  min-height: 44px; padding: 8px 16px; border: 1px solid var(--accent); border-radius: var(--wc-radius, 6px);
  background: var(--accent); color: var(--on-accent, #fff); font: inherit; font-weight: 600; cursor: pointer;
}
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] .file-picker-actions { border-top: 1px solid var(--border); }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] .file-picker-actions button { flex: 1 1 auto; min-height: 44px; }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] .file-picker-body > p { margin: 0 0 12px; }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] [role=alert] { color: var(--danger, #a11); }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] [role=alert]:empty { display: none; }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] ul { margin: 0; padding: 0; list-style: none; }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] li { padding-block: 10px; border-top: 1px solid var(--border); }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] label {
  display: grid; grid-template-columns: 20px minmax(0, 1fr); align-items: center; align-content: center; gap: 0 10px;
  min-height: 44px; padding-bottom: 6px; cursor: pointer;
}
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] label input { width: 20px; height: 20px; margin: 0; accent-color: var(--accent); }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] label strong { font-weight: 600; }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] label span { grid-column: 2; color: var(--fg-muted, var(--muted)); font-size: 13px; }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] li p { margin: 0 0 4px; font-size: 13px; line-height: 1.45; }
dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] label + div { padding-inline-start: 30px; }
@media (min-width: 560px) {
  dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] label { grid-template-columns: 20px minmax(0, 1fr) auto; }
  dialog[${APPROVAL_AHEAD_DIALOG_ATTR}] label span { grid-column: 3; }
}
`;
