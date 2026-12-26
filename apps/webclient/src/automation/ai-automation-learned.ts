/** D-410 slice 7, part 3 — an AI automation's learned rules (§17.1; ruling 24). On its dish's page, its own; on
 *  Contracts, every automation's, each naming its automation and linking to its page. Each rule says what it lets go
 *  without asking, where it holds, when it was learned and when it lapses, and, opened, the asks that taught it, each
 *  naming its case and linking to it. End rule asks once more, saying what ending does, then ends it
 *  (`ai_automation.learned.end`): what it covers asks again, and three more approvals within 30 days teach it again.
 *
 *  A panel that owns its DOM, as the page's log does: the page places its host, and a read again keeps each rule still
 *  listed, with the asks the owner opened and their place on its buttons. Read again when one of its automation's cases
 *  changes (an approval that teaches, a Deny that ends a rule), when its page opens again, and after End rule. On its
 *  page, a server without the calls says so once; on Contracts the panel stays hidden then, as it does with no rules,
 *  as Contracts' other rules do. */
import {
  AI_AUTOMATION_LEARN_APPROVALS, AI_AUTOMATION_LEARNED_FOR_MS,
  type AiAutomationLearnedEnd, type AiAutomationLearnedEndRequest, type AiAutomationLearnedList,
  type AiAutomationLearnedRequest, type AiAutomationLearnedRule,
} from '@recued/contracts';

import { aiLogEntryLine, fillAiLogEntryAbout } from '../chat/ai-automation-case-bar.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeChatSessionAddress } from '../shell/route.js';

/** On the panel: its automation's id, or '' on Contracts, where it lists every automation's. */
export const AI_AUTOMATION_LEARNED_ATTR = 'data-recued-ai-automation-learned';
/** On each rule: `<automation id>:<key hash>`. */
export const AI_AUTOMATION_LEARNED_RULE_ATTR = 'data-recued-ai-automation-learned-rule';
/** On a rule's End rule, its End it and its Cancel. */
export const AI_AUTOMATION_LEARNED_END_ATTR = 'data-recued-ai-automation-learned-end';
export const AI_AUTOMATION_LEARNED_CONFIRM_ATTR = 'data-recued-ai-automation-learned-confirm';
export const AI_AUTOMATION_LEARNED_CANCEL_ATTR = 'data-recued-ai-automation-learned-cancel';
/** On the panel's Try again. */
export const AI_AUTOMATION_LEARNED_AGAIN_ATTR = 'data-recued-ai-automation-learned-again';

const APPROVALS = String(AI_AUTOMATION_LEARN_APPROVALS);
const DAYS = String(Math.round(AI_AUTOMATION_LEARNED_FOR_MS / 86_400_000));

export const AI_AUTOMATION_LEARNED_WORDS = {
  heading: 'What it has learned',
  headingAll: 'What your AI automations have learned',
  lead: `Each rule lets one kind of action go without asking, because you approved it ${APPROVALS} times within ${DAYS}`
    + ` days. It lasts ${DAYS} days from when it was learned.`,
  leadAll: `Each rule lets one kind of an AI automation's actions go without asking, because you approved it ${APPROVALS}`
    + ` times within ${DAYS} days. It lasts ${DAYS} days from when it was learned.`,
  reading: 'Reading what it has learned…',
  // D-410 slice 10, part 4 — said true with Auto on or off: the panel lists one automation's, or every one's.
  none: `Nothing yet. Where its grid says Ask until learned, an action you approve ${APPROVALS} times within ${DAYS} days`
    + ' is learned: while Auto is on, the next like it goes without asking.',
  unavailable: 'What it has learned needs a newer Recued server. Update your server to see it.',
  failed: 'Could not read what it has learned',
  stale: 'What it has learned may be out of date',
  again: 'Try again',
  rehearsal: 'In rehearsal: what it covers still asks you, until Auto is on.',
  taught: (count: number): string => (count === 1 ? 'The ask that taught it' : `The ${String(count)} asks that taught it`),
  taughtGone: 'The asks that taught it were deleted with their cases.',
  itsCase: 'Its case',
  end: 'End rule',
  confirm: `What it covers asks you again from now, and ${APPROVALS} more approvals within ${DAYS} days teach it again.`,
  endIt: 'End it',
  ending: 'Ending…',
  cancel: 'Cancel',
  endFailed: 'Could not end it',
} as const;

/** Each rule's confirm line has an id of its own, for its End it to name. */
let confirmSeq = 0;

/** How long after one of its cases changes it is read again: the changes of one turn come together. */
export const AI_AUTOMATION_LEARNED_AGAIN_MS = 400;

/** A day as the owner reads it: "7 Dec 2026", in their locale. */
const dayOf = (ms: number): string => {
  try {
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
};

/** A rule's line under what it lets go: where it holds, when it was learned, when it lapses. */
export const aiAutomationLearnedMeta = (rule: Pick<AiAutomationLearnedRule, 'where' | 'learned_at' | 'lapses_at'>): string =>
  `${rule.where} · learned ${dayOf(rule.learned_at)} · lapses ${dayOf(rule.lapses_at)}`;

const ruleId = (rule: Pick<AiAutomationLearnedRule, 'automation_id' | 'key_hash'>): string =>
  `${rule.automation_id}:${rule.key_hash}`;

export interface AiAutomationLearnedPanel {
  /** Its automation; undefined on Contracts. */
  readonly automation_id: string | undefined;
  readonly host: HTMLElement;
  /** One of its automation's cases changed (on Contracts, any's): read again, after a short wait. */
  changed(): void;
  /** Read again now (its page opened again). */
  refresh(): void;
  /** End rule is on its way. */
  hasInFlightWork(): boolean;
  dispose(): void;
}

export const mountAiAutomationLearnedPanel = (options: {
  readonly document: Document;
  /** Its automation. Absent: every automation's (Contracts). */
  readonly automation_id?: string;
  readonly read: (request: AiAutomationLearnedRequest) => Promise<AiAutomationLearnedList>;
  readonly end: (request: AiAutomationLearnedEndRequest) => Promise<AiAutomationLearnedEnd>;
  /** Where an automation's page is: on Contracts, each rule links its automation there. */
  readonly automationHref?: (automation_id: string) => string;
  /** On Contracts: hidden while it lists nothing, and on a server without the calls. */
  readonly hideWhenEmpty?: boolean;
  readonly headingLevel?: 2 | 3;
  readonly againMs?: number;
  /** A rule was ended: what else on the page counts the rules reads again (its What it does). */
  readonly onEnded?: () => void;
}): AiAutomationLearnedPanel => {
  const doc = options.document;
  const all = options.automation_id === undefined;
  const W = AI_AUTOMATION_LEARNED_WORDS;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className !== undefined) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  /** Children in order, one `appendChild` each. */
  const put = (parent: HTMLElement, ...children: HTMLElement[]): void => { for (const child of children) parent.appendChild(child); };
  const button = (attr: string, className: string, text: string): HTMLButtonElement => {
    const element = node('button', className, text);
    element.type = 'button';
    element.setAttribute(attr, '');
    return element;
  };

  const host = node('section', 'automation-detail-section ai-learned');
  host.setAttribute(AI_AUTOMATION_LEARNED_ATTR, options.automation_id ?? '');
  host.setAttribute('aria-label', all ? W.headingAll : W.heading);
  const heading = node(options.headingLevel === 2 ? 'h2' : 'h3', 'ai-learned-heading', all ? W.headingAll : W.heading);
  heading.tabIndex = -1;
  const lead = node('p', 'ai-learned-lead', all ? W.leadAll : W.lead);
  const status = node('p', 'ai-learned-status');
  status.setAttribute('role', 'status');
  const problem = node('div', 'ai-learned-problem');
  problem.setAttribute('role', 'alert');
  const problemText = node('span');
  const again = button(AI_AUTOMATION_LEARNED_AGAIN_ATTR, 'ai-learned-button', W.again);
  put(problem, problemText, again);
  const list = node('ul', 'ai-learned-list');
  put(host, heading, lead, status, problem, list);

  let shown: readonly AiAutomationLearnedRule[] | null = null;
  let reading = false;
  let failed: string | null = null;
  let unavailable = false;
  let againQueued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  /** The rule whose End rule asks once more, the one being ended, and why an end failed, by rule. */
  let confirming: string | null = null;
  let ending: string | null = null;
  const endErrors = new Map<string, string>();

  interface Item {
    readonly element: HTMLLIElement;
    readonly what: HTMLElement;
    readonly meta: HTMLElement;
    readonly automation: HTMLElement;
    readonly rehearsal: HTMLElement;
    readonly taught: HTMLDetailsElement;
    readonly taughtSummary: HTMLElement;
    readonly taughtList: HTMLOListElement;
    readonly taughtGone: HTMLElement;
    readonly actions: HTMLElement;
    readonly end: HTMLButtonElement;
    readonly confirm: HTMLElement;
    readonly confirmText: HTMLElement;
    readonly endIt: HTMLButtonElement;
    readonly cancel: HTMLButtonElement;
    readonly error: HTMLElement;
    said: string;
  }
  const items = new Map<string, Item>();

  const show = (element: HTMLElement, on: boolean): void => { element.hidden = !on; };
  const setText = (element: HTMLElement, text: string): void => { if (element.textContent !== text) element.textContent = text; };
  const busy = (element: HTMLButtonElement, on: boolean): void => {
    if (on) {
      element.setAttribute('aria-disabled', 'true');
      element.setAttribute('aria-busy', 'true');
    } else {
      element.removeAttribute('aria-disabled');
      element.removeAttribute('aria-busy');
    }
  };

  /** What the rule says, filled again only when the server says something new of it. */
  const fill = (item: Item, rule: AiAutomationLearnedRule): void => {
    const said = JSON.stringify([rule.what, rule.where, rule.learned_at, rule.lapses_at, rule.automation_name ?? null,
      rule.rehearsal === true,
      rule.taught_by.map((ask) => [ask.action_id, ask.outcome ?? null, ask.chat_session_id, ask.case_name ?? null])]);
    if (item.said === said) return;
    item.said = said;
    item.what.textContent = rule.what;
    item.meta.textContent = aiAutomationLearnedMeta(rule);
    item.automation.textContent = '';
    if (all) {
      const name = rule.automation_name ?? 'An AI automation';
      const href = options.automationHref?.(rule.automation_id);
      if (href !== undefined) {
        const link = node('a', 'ai-learned-automation-link', name);
        link.href = href;
        link.setAttribute('aria-label', `${name}: its page`);
        item.automation.appendChild(link);
      } else {
        item.automation.textContent = name;
      }
    }
    show(item.automation, all);
    show(item.rehearsal, rule.rehearsal === true);
    item.taughtSummary.textContent = W.taught(rule.taught_by.length);
    item.taughtList.textContent = '';
    for (const ask of rule.taught_by) {
      const line = aiLogEntryLine(ask);
      const entry = node('li', 'ai-learned-ask');
      const head = node('p', 'ai-learned-ask-head');
      put(head, node('strong', undefined, line.what), node('span', 'ai-learned-ask-rest', line.rest));
      const about = node('p', 'ai-learned-ask-about');
      fillAiLogEntryAbout(doc, about, line.about);
      put(entry, head, about);
      if (ask.chat_session_id !== null) {
        const link = node('a', 'ai-learned-ask-case', `${W.itsCase} `);
        link.href = serializeChatSessionAddress({ sessionId: ask.chat_session_id });
        link.setAttribute('aria-label', `${W.itsCase}: ${line.said}`);
        const arrow = node('span', undefined, '→');
        arrow.setAttribute('aria-hidden', 'true');
        link.appendChild(arrow);
        entry.appendChild(link);
      }
      item.taughtList.appendChild(entry);
    }
    show(item.taught, rule.taught_by.length > 0);
    show(item.taughtGone, rule.taught_by.length === 0);
    const named = `${rule.what} (${rule.where})`;
    item.end.setAttribute('aria-label', `${W.end}: ${named}`);
    item.endIt.setAttribute('aria-label', `${W.endIt}: ${named}`);
    item.cancel.setAttribute('aria-label', `${W.cancel}: keep ${named}`);
  };

  const make = (rule: AiAutomationLearnedRule): Item => {
    const id = ruleId(rule);
    const element = node('li', 'ai-learned-rule');
    element.setAttribute(AI_AUTOMATION_LEARNED_RULE_ATTR, id);
    const what = node('p', 'ai-learned-what');
    const meta = node('p', 'ai-learned-meta');
    const automation = node('p', 'ai-learned-automation');
    const rehearsal = node('p', 'ai-learned-note', W.rehearsal);
    const taught = node('details', 'ai-learned-taught');
    const taughtSummary = node('summary');
    const taughtList = node('ol', 'ai-learned-asks');
    put(taught, taughtSummary, taughtList);
    const taughtGone = node('p', 'ai-learned-note', W.taughtGone);
    const actions = node('div', 'ai-learned-actions');
    const end = button(AI_AUTOMATION_LEARNED_END_ATTR, 'ai-learned-button', W.end);
    actions.appendChild(end);
    const confirm = node('div', 'ai-learned-confirm');
    const confirmText = node('p', 'ai-learned-confirm-text', W.confirm);
    confirmSeq += 1;
    confirmText.id = `ai-learned-confirm-${String(confirmSeq)}`;
    const endIt = button(AI_AUTOMATION_LEARNED_CONFIRM_ATTR, 'ai-learned-button ai-learned-danger', W.endIt);
    endIt.setAttribute('aria-describedby', confirmText.id);
    const cancel = button(AI_AUTOMATION_LEARNED_CANCEL_ATTR, 'ai-learned-button', W.cancel);
    const confirmActions = node('div', 'ai-learned-actions');
    put(confirmActions, endIt, cancel);
    put(confirm, confirmText, confirmActions);
    const error = node('p', 'ai-learned-error');
    error.setAttribute('role', 'alert');
    put(element, what, meta, automation, rehearsal, taught, taughtGone, actions, confirm, error);
    const item: Item = {
      element, what, meta, automation, rehearsal, taught, taughtSummary, taughtList, taughtGone, actions, end, confirm,
      confirmText, endIt, cancel, error, said: '',
    };
    end.addEventListener('click', () => {
      if (ending !== null) return;
      confirming = id;
      endErrors.delete(id);
      paint();
      endIt.focus({ preventScroll: true });
    });
    cancel.addEventListener('click', () => {
      if (ending === id) return;
      confirming = null;
      paint();
      end.focus({ preventScroll: true });
    });
    endIt.addEventListener('click', () => { void endRule(rule.automation_id, rule.key_hash, id); });
    fill(item, rule);
    return item;
  };

  /** The rules as `rules` says, in its order: new ones go in where they belong and gone ones go, and a rule still listed
   *  keeps its element (its opened asks, and the owner's place on its buttons). The owner on a rule that went is put on
   *  the next rule's End rule, else the heading, never the page's top. */
  const sync = (rules: readonly AiAutomationLearnedRule[]): void => {
    const wanted = new Set(rules.map(ruleId));
    let lost = false;
    let after: string | undefined;
    const order = [...items.keys()];
    for (const [id, item] of items) {
      if (wanted.has(id)) continue;
      if (item.element.contains(doc.activeElement)) {
        lost = true;
        after = order.slice(order.indexOf(id) + 1).find((next) => wanted.has(next));
      }
      item.element.remove();
      items.delete(id);
      if (confirming === id) confirming = null;
      endErrors.delete(id);
    }
    let next: Element | null = list.firstElementChild;
    for (const rule of rules) {
      const id = ruleId(rule);
      const have = items.get(id);
      if (have === undefined) {
        const item = make(rule);
        items.set(id, item);
        list.insertBefore(item.element, next);
        continue;
      }
      if (have.element !== next) list.insertBefore(have.element, next);
      fill(have, rule);
      next = have.element.nextElementSibling;
    }
    if (lost) ((after !== undefined ? items.get(after)?.end : undefined) ?? heading).focus({ preventScroll: true });
  };

  const paint = (): void => {
    if (disposed) return;
    const rules = unavailable ? [] : shown ?? [];
    const statusText = unavailable ? W.unavailable
      : shown === null ? (reading ? W.reading : '')
        : rules.length === 0 ? W.none : '';
    setText(status, statusText);
    show(status, statusText !== '');
    show(lead, !unavailable && rules.length > 0);
    const problemWords = failed === null || unavailable ? '' : `${shown === null ? W.failed : W.stale}: ${failed}`;
    setText(problemText, problemWords);
    show(problem, problemWords !== '');
    busy(again, reading);
    sync(rules);
    show(list, rules.length > 0);
    for (const [id, item] of items) {
      const asking = confirming === id;
      const isEnding = ending === id;
      show(item.actions, !asking);
      show(item.confirm, asking);
      setText(item.endIt, isEnding ? W.ending : W.endIt);
      busy(item.endIt, isEnding);
      busy(item.cancel, isEnding);
      busy(item.end, ending !== null);
      const error = endErrors.get(id);
      setText(item.error, error === undefined ? '' : `${W.endFailed}: ${error}`);
      show(item.error, error !== undefined);
    }
    // On Contracts it is dormant until it has something to say, as Contracts' other rules are.
    if (options.hideWhenEmpty === true) host.hidden = unavailable || (rules.length === 0 && problemWords === '');
  };

  const read = (): void => {
    if (disposed || unavailable) return;
    if (reading) {
      againQueued = true;
      return;
    }
    const owned = doc.activeElement === again;
    reading = true;
    paint();
    void (async () => {
      let fresh: AiAutomationLearnedList | undefined;
      let error: unknown;
      try {
        fresh = await options.read(all ? {} : { automation_id: options.automation_id! });
      } catch (thrown) {
        error = thrown;
      }
      if (disposed) return;
      reading = false;
      if (fresh !== undefined) {
        failed = null;
        // An answer without its list (a fixture, a server that said nothing) lists nothing rather than breaking the page.
        shown = Array.isArray(fresh?.rules) ? fresh.rules : [];
      } else {
        const classified = classifyRpcError(error);
        if (classified.code === 'unknown_method') unavailable = true;
        else failed = classified.copy;
      }
      paint();
      // Who pressed Try again is kept on the panel: on it again when it failed again, else on its heading.
      if (owned && (doc.activeElement === again || doc.activeElement === doc.body)) {
        (problem.hidden ? heading : again).focus({ preventScroll: true });
      }
      if (againQueued) {
        againQueued = false;
        read();
      }
    })();
  };

  const endRule = async (automation_id: string, key_hash: string, id: string): Promise<void> => {
    if (disposed || ending !== null) return;
    ending = id;
    endErrors.delete(id);
    paint();
    try {
      await options.end({ automation_id, key_hash });
      if (disposed) return;
      confirming = null;
      // Gone from the list at once: ended now, or ended or lapsed already (`ended: false`), it is no rule either way.
      shown = (shown ?? []).filter((rule) => ruleId(rule) !== id);
      options.onEnded?.();
    } catch (thrown) {
      if (disposed) return;
      endErrors.set(id, classifyRpcError(thrown).copy);
    } finally {
      ending = null;
    }
    paint();
    // The owner on End it that failed stays there; one whose rule went is moved by `sync`.
    read();
  };

  const onAgain = (): void => { if (!reading && failed !== null) read(); };
  again.addEventListener('click', onAgain);

  paint();
  read();

  return {
    automation_id: options.automation_id,
    host,
    changed() {
      if (disposed || unavailable || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        read();
      }, options.againMs ?? AI_AUTOMATION_LEARNED_AGAIN_MS);
    },
    refresh() { read(); },
    hasInFlightWork: () => ending !== null,
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      again.removeEventListener('click', onAgain);
      host.remove();
    },
  };
};

/** Self-scoped, so the Automation page and Contracts each add it to their own styles. */
export const AI_AUTOMATION_LEARNED_STYLES = `
/* What it hides stays hidden: a page's own classes would show it otherwise. */
.ai-learned[hidden], .ai-learned [hidden] { display: none !important; }
.ai-learned { min-width: 0; }
.ai-learned-heading { margin: 0 0 8px; }
/* On Contracts, as its other rules' headings are; the Automation page sizes its own sections' headings. */
h2.ai-learned-heading { font-size: 15px; font-weight: 650; }
.ai-learned a { color: var(--accent); }
.ai-learned-lead { margin: 0 0 12px; color: var(--muted, var(--fg-muted)); overflow-wrap: anywhere; }
.ai-learned-status { margin: 0; color: var(--muted, var(--fg-muted)); overflow-wrap: anywhere; }
.ai-learned-problem { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 12px; color: var(--danger, var(--fail)); overflow-wrap: anywhere; }
.ai-learned-list { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; min-width: 0; }
.ai-learned-rule { display: grid; gap: 4px; min-width: 0; padding: 10px 0 0; border-top: 1px solid var(--border); }
.ai-learned-rule:first-child { padding-top: 0; border-top: 0; }
.ai-learned-what { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.ai-learned-meta, .ai-learned-automation, .ai-learned-note { margin: 0; font-size: 13px; color: var(--muted, var(--fg-muted)); overflow-wrap: anywhere; }
.ai-learned-automation-link { display: inline-flex; align-items: center; }
.ai-learned-taught { min-width: 0; }
.ai-learned-taught > summary { cursor: pointer; font-size: 13px; }
.ai-learned-asks { display: grid; gap: 6px; margin: 6px 0 0; padding-left: 18px; min-width: 0; }
.ai-learned-ask { display: grid; gap: 2px; min-width: 0; }
.ai-learned-ask-head, .ai-learned-ask-about { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.ai-learned-ask-rest { color: var(--muted, var(--fg-muted)); }
/* A flex row, so its arrow keeps its space. */
.ai-learned-ask-case { justify-self: start; display: inline-flex; align-items: center; gap: 4px; font-size: 13px; }
.ai-learned-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
/* Its own buttons, alike on the Automation page and on Contracts. */
.ai-learned-button { box-sizing: border-box; min-height: 36px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--fg); padding: 6px 10px; font: inherit; font-size: 13px; cursor: pointer; }
.ai-learned-button[aria-disabled="true"] { cursor: not-allowed; opacity: .65; }
.ai-learned-confirm { display: grid; gap: 6px; min-width: 0; }
.ai-learned-confirm-text { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.ai-learned-danger { border-color: var(--danger, var(--fail)); color: var(--danger, var(--fail)); }
.ai-learned-error { margin: 0; font-size: 13px; color: var(--danger, var(--fail)); overflow-wrap: anywhere; }
@media (max-width: 640px) {
  .ai-learned-automation-link, .ai-learned-ask-case { min-height: 44px; }
  /* Still a list item, so it keeps its open-or-closed marker. */
  .ai-learned-taught > summary { display: list-item; box-sizing: border-box; min-height: 44px; padding: 12px 0; }
  .ai-learned-button { min-height: 44px; }
}
`;
