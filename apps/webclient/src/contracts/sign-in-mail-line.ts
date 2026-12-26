/** D-423 P1, line 2 — on a contract's page, above its switches: the owner's mail brings sign-in codes and password links,
 *  about how many, and what this app is told when one reaches it.
 *
 *  Shown as soon as the contract lets its app read mail, and gone when it does not: a switch turned on under the tabs brings
 *  it up here, so what the switch opens is said the moment it opens. The choice is saved when it is made. ⛔ It is a request
 *  to the app and the page says so: the email reaches it either way, and nothing on this line is a lock.
 *
 *  A server from before it answers `unknown_method`, and the line never shows. */

import type { SignInMailChoice, SignInMailView } from '@recued/contracts';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface SignInMailCallers {
  /** `collection.contract.signInMail`. */
  readonly read: (args: { contract_id: string }) => Promise<SignInMailView>;
  /** `collection.contract.setSignInMail`. */
  readonly choose: (args: { contract_id: string; sign_in_mail: SignInMailChoice }) => Promise<unknown>;
}

export interface SignInMailLineMount {
  readonly root: HTMLElement;
  /** Read again: a switch of this contract was just turned on or off. */
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  /** Whether a choice is on its way: the page keeps itself until it settles. */
  pending(): boolean;
  dispose(): void;
}

/** The kind the line reads again on, pinned against `WEBCLIENT_DEFAULT_SUBSCRIPTIONS` by its test. */
export const SIGN_IN_MAIL_BROADCAST_KIND = 'contract.contract_definition_changed';

export const SIGN_IN_MAIL_LINE_ATTR = 'data-recued-sign-in-mail';
export const SIGN_IN_MAIL_CHOICE_ATTR = 'data-recued-sign-in-mail-choice';
export const SIGN_IN_MAIL_ERROR_ATTR = 'data-recued-sign-in-mail-error';

/** What a server answers when it has nothing to say here: it is from before this, reads no mail, or the contract is gone. */
const NOTHING_HERE: ReadonlySet<string | null> = new Set(['unknown_method', 'not_configured', 'not_found']);

export const signInMailSentence = (found: SignInMailView['found']): string => {
  if (found === undefined) return 'Your mail can bring sign-in codes and password links.';
  const over = found.days === 1 ? 'the last day' : `the last ${String(found.days)} days`;
  return found.emails === 0 ? `Your mail can bring sign-in codes and password links. None came in ${over}.`
    : `Your mail brings sign-in codes and password links, ${found.emails === 1 ? 'one' : `about ${String(found.emails)}`} in ${over}.`;
};

/** Both states by name: a tick alone would leave the other one to be guessed. */
const CHOICES: Readonly<Record<SignInMailChoice, { readonly label: string; readonly means: string }>> = {
  ask_first: { label: 'is told to ask me first', means: 'Below each such email stands one line for the app: you want to be asked before it is used. Most AIs follow it. It is not a lock.' },
  may_use: { label: 'may use them', means: 'The app gets these emails like any other. Nothing tells it to ask you first.' },
};

export const mountSignInMailLine = (options: {
  readonly document: Document;
  readonly contractId: string;
  readonly callers: SignInMailCallers;
  readonly subscribe?: BroadcastSubscriber['on'];
}): SignInMailLineMount => {
  const { document: doc, contractId, callers } = options;
  const root = doc.createElement('section');
  root.setAttribute(SIGN_IN_MAIL_LINE_ATTR, '');
  root.setAttribute('aria-label', 'Sign-in codes in your mail');
  root.hidden = true;
  const sentence = doc.createElement('p');
  const label = doc.createElement('label');
  const who = doc.createElement('span');
  who.textContent = 'This app';
  const choice = doc.createElement('select');
  choice.setAttribute(SIGN_IN_MAIL_CHOICE_ATTR, '');
  for (const [value, { label: text }] of Object.entries(CHOICES)) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = text;
    choice.append(option);
  }
  label.append(who, choice);
  const means = doc.createElement('p');
  means.setAttribute('role', 'status');
  const problem = doc.createElement('p');
  problem.setAttribute('role', 'alert');
  problem.setAttribute(SIGN_IN_MAIL_ERROR_ATTR, '');
  root.append(sentence, label, means, problem);

  let view: SignInMailView | undefined;
  let failed: string | null = null;
  let busy = false;
  let disposed = false;
  let generation = 0;
  let loading: Promise<void> = Promise.resolve();

  const render = (): void => {
    root.hidden = view?.reads_mail !== true;
    if (view === undefined) return;
    sentence.textContent = signInMailSentence(view.found);
    choice.value = view.sign_in_mail;
    choice.disabled = busy;
    means.textContent = CHOICES[view.sign_in_mail].means;
    problem.textContent = failed ?? '';
    problem.hidden = failed === null;
  };

  function refresh(): Promise<void> {
    const mine = (generation += 1);
    loading = (async () => {
      try {
        const read = await callers.read({ contract_id: contractId });
        if (disposed || mine !== generation) return;
        view = read;
      } catch (error) {
        if (disposed || mine !== generation) return;
        const { code, suppressible } = classifyRpcError(error);
        if (suppressible) return;
        // What stood here stays while a read fails; nothing is said that was never read.
        if (NOTHING_HERE.has(code)) view = undefined;
      }
      render();
    })();
    return loading;
  }

  const choose = async (): Promise<void> => {
    if (busy || view === undefined) return;
    const before = view, sign_in_mail = choice.value as SignInMailChoice;
    if (sign_in_mail === before.sign_in_mail) return;
    busy = true;
    failed = null;
    generation += 1; // a read already on its way speaks of before this choice
    view = { ...before, sign_in_mail };
    render();
    try {
      await callers.choose({ contract_id: contractId, sign_in_mail });
    } catch (error) {
      view = before;
      failed = `Recued could not save this: ${classifyRpcError(error).copy.replace(/^collection\.contract\.\w+: /u, '')}`;
    }
    busy = false;
    if (!disposed) { render(); choice.focus({ preventScroll: true }); }
  };
  choice.addEventListener('change', () => { void choose(); });

  const stopListening = options.subscribe?.(SIGN_IN_MAIL_BROADCAST_KIND, (event) => {
    if (!disposed && !busy && event.contract_id === contractId) void refresh();
  });
  void refresh();

  return {
    root,
    refresh: () => (disposed ? Promise.resolve() : refresh()),
    whenLoaded: () => loading,
    pending: () => busy,
    dispose: () => { disposed = true; stopListening?.(); root.remove(); },
  };
};

/** Self-scoped CSS for the page's one `<style>`. */
export const SIGN_IN_MAIL_STYLES = `
[${SIGN_IN_MAIL_LINE_ATTR}] {
  display: grid; gap: 6px; padding: clamp(12px, 2vw, 16px) clamp(14px, 2vw, 20px);
  border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 10px); background: var(--surface);
}
[${SIGN_IN_MAIL_LINE_ATTR}] p { margin: 0; max-width: 78ch; line-height: 1.5; overflow-wrap: anywhere; }
[${SIGN_IN_MAIL_LINE_ATTR}] p:first-child { font-weight: 600; }
[${SIGN_IN_MAIL_LINE_ATTR}] label { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
[${SIGN_IN_MAIL_LINE_ATTR}] select { flex: 0 1 auto; min-height: 44px; max-width: 100%; font: inherit; }
[${SIGN_IN_MAIL_LINE_ATTR}] p[role=status] { color: var(--muted); font-size: 13px; }
[${SIGN_IN_MAIL_LINE_ATTR}] p[role=alert] { color: var(--danger, #a11); font-size: 13px; }
`;
