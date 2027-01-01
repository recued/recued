/** D-419 §5.10, §5.11 — one goal's page (`#automation/goals/<id>`): it is read as it opens and again when the goal or what
 *  waits in its automations changes, and each part is painted only when it changed.
 *
 *  ⛔ The approvals here are the app's own, answered by the same call as everywhere (`mountAsksPanel`): the goal never
 *  answers one. Which steps ask is each automation's own setting, the panel its page has, not a copy kept by the goal. */

import {
  goalAutomationKey, type Conn, type Goal, type GoalAutomationRef, type GoalEntry, type GoalPage, type GoalWaiting, type ServerPendingAsk, type ServerRpcRegistry,
  type TriggerPreapprovalTrigger,
} from '@recued/contracts';
import { approvalsShown, renderAskCard } from '@recued/ui-shared/approval-card';

import { mountAsksPanel } from '../approvals/asks-panel.js';
import { createHiddenValues } from '../approvals/hidden-values.js';
import { aiAutomationAskLinks, askEmailLinks, heldAskChatLink, heldBatchCallLinks } from '../approvals/pending-chat-plans-store.js';
import { renderPreapprovalAsk } from '../approvals/preapproval-route.js';
import {
  createTriggerPreapprovalSupport, mountTriggerPreapprovalPanel, type TriggerPreapprovalPanelCallers, type TriggerPreapprovalPanelMount,
} from '../contracts/trigger-preapproval-panel.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';
import { mountGoalForm, type GoalFormMount } from './goal-form.js';
import {
  GOAL_ACTION_ATTR, GOAL_AUTOMATION_ATTR, GOAL_COUNTED_ATTR, GOAL_RESULT_ATTR, GOAL_STEPS_SLOT_ATTR, renderGoalAsk, renderGoalAutomations, renderGoalFoot, renderGoalHead, renderGoalNumber, renderGoalTrail,
  renderGoalTell, renderGoalWork, type GoalHeadView, type GoalWorkView,
} from './goal-page-parts.js';
import { goalDayWords, goalResultCopied, goalWaitWords } from './goal-words.js';

/** On the page: its goal's id. */
export const GOAL_PAGE_ATTR = 'data-goal-page';
/** On each step that waits: its approval's id. */
export const GOAL_WAIT_ATTR = 'data-goal-wait';
/** The trail's lines shown at first, and how many more each time. */
const TRAIL_LINES = 20;
/** A burst of changes is read once. */
export const GOAL_REFRESH_MS = 250;

export interface GoalPageOptions {
  readonly call: Conn<ServerRpcRegistry>;
  readonly subscribe?: BroadcastSubscriber['on'];
  readonly beginWork: () => () => void;
  /** The goal was deleted: there is nothing left to show here. */
  readonly closed: () => void;
  /** What starts a dish on its own, from the lists around this page; nothing while they are read. */
  readonly startsOf: (dish_id: string) => readonly TriggerPreapprovalTrigger[] | undefined;
  /** Nothing while the names are read, or once the recipe was deleted. */
  readonly recipeName: (recipe_id: string) => string | undefined;
  /** It was read and painted for the first time. */
  readonly opened: () => void;
  readonly now: () => number;
}
export interface GoalPageMount {
  readonly goal_id: string;
  readonly host: HTMLElement;
  refresh(): Promise<void>;
  /** The lists around it were read again: what starts its automations may be known now. */
  aroundChanged(): void;
  /** What the owner would lose by leaving: changes to the goal, or what they were about to tell it. */
  draft(): 'goal' | 'told' | undefined;
  pending(): boolean;
  dispose(): void;
}

/** What tells a control or a link of the page from its others, before and after it is painted. */
const TELLS = [GOAL_ACTION_ATTR, 'name', 'value', 'href'] as const;

const PARTS = ['head', 'ask', 'number', 'waits', 'work', 'tell', 'automations', 'trail', 'foot'] as const;
type Part = typeof PARTS[number];

export const mountGoalPage = (doc: Document, goal_id: string, options: GoalPageOptions): GoalPageMount => {
  const { call, now } = options;
  const host = doc.createElement('section');
  host.className = 'goal-page';
  host.setAttribute(GOAL_PAGE_ATTR, goal_id);
  const parts = Object.fromEntries(PARTS.map((part): [Part, HTMLElement] => {
    const el = doc.createElement(part === 'head' ? 'header' : part === 'foot' ? 'div' : 'section');
    el.className = `goal-part goal-${part}`; el.hidden = true;
    return [part, el];
  })) as Record<Part, HTMLElement>;
  const notice = doc.createElement('p');
  notice.className = 'automation-section-hint'; notice.setAttribute('role', 'status'); notice.textContent = 'Reading your goal…';
  /** What the form takes the place of while the goal is edited. */
  const body = doc.createElement('div');
  body.className = 'goal-body'; body.append(...PARTS.map((part) => parts[part]));
  host.append(notice, body);

  let page: GoalPage | undefined; let head: GoalHeadView = { busy: false };
  /** The result the owner is asked about, and the one they just copied. */
  let onResult: Pick<GoalWorkView, 'deleting' | 'copied'> = {};
  let disposed = false; let reads = 0; let form: GoalFormMount | undefined;
  /** Every line of its trail read so far, the newest first, and how many of them show. */
  let trail: readonly GoalEntry[] = []; let lines = TRAIL_LINES; let readingOlder = false;

  const painted = new Map<Part, string>();
  const heading = (): HTMLElement | null => body.querySelector<HTMLElement>('[data-goal-heading]');
  /** Paint a part if it changed. A number being typed and what is open stay, and focus goes back to the control or link it
   *  was on, else to the automation it was about, or to the goal's words. */
  const put = (part: Part, html: string): void => {
    if (painted.get(part) === html) return;
    painted.set(part, html);
    const el = parts[part]; const active = el.contains(doc.activeElement) ? doc.activeElement as HTMLElement : null;
    const typed = el.querySelector<HTMLInputElement>('input[name="value"]')?.value;
    // What it prepared, by its id, or the one list of what its number counts.
    const folds = (): HTMLDetailsElement[] => Array.from(el.querySelectorAll<HTMLDetailsElement>(`details:is([${GOAL_RESULT_ATTR}], [${GOAL_COUNTED_ATTR}])`));
    const open = new Set(folds().flatMap((one) => (one.open ? [one.getAttribute(GOAL_RESULT_ATTR)] : [])));
    el.innerHTML = html; el.hidden = html === '';
    for (const one of folds()) one.open = open.has(one.getAttribute(GOAL_RESULT_ATTR));
    const field = el.querySelector<HTMLInputElement>('input[name="value"]');
    if (field !== null && typed !== undefined) field.value = typed;
    if (active === null) return;
    const same = !TELLS.some((attr) => active.hasAttribute(attr)) ? undefined
      : Array.from(el.querySelectorAll<HTMLElement>(active.tagName)).find((one) => TELLS.every((attr) => one.getAttribute(attr) === active.getAttribute(attr)));
    const about = Array.from(el.querySelectorAll(`[${GOAL_AUTOMATION_ATTR}]`)).find((one) => one.getAttribute(GOAL_AUTOMATION_ATTR) === active.getAttribute('value'))?.querySelector('a');
    (same ?? about ?? el.querySelector<HTMLElement>('[data-goal-work-title]') ?? heading())?.focus({ preventScroll: true });
  };

  // ── Which steps ask (§5.11): each automation's own panel, kept while the page is painted.
  const callers: TriggerPreapprovalPanelCallers = {
    choices: (args) => call('collection.contract.triggerPreapprovalChoices', args),
    grant: (args) => call('collection.contract.grantTriggerPreapproval', args, { replay: false }),
    revoke: (args) => call('collection.contract.revokeTriggerPreapproval', args, { replay: false }),
  };
  const support = createTriggerPreapprovalSupport(callers.choices);
  const steps = new Map<string, { readonly starts: string; readonly el: HTMLDetailsElement; panels: TriggerPreapprovalPanelMount[] }>();
  const startsOf = (ref: GoalAutomationRef): readonly TriggerPreapprovalTrigger[] =>
    (ref.kind === 'prompt' ? [{ kind: 'prompt_schedule', schedule_id: ref.schedule_id }] : options.startsOf(ref.dish_id) ?? []);
  const stepsOf = (ref: GoalAutomationRef): HTMLElement | undefined => {
    const key = goalAutomationKey(ref); const triggers = startsOf(ref); const starts = JSON.stringify(triggers);
    const kept = steps.get(key);
    if (kept?.starts === starts) return kept.el;
    for (const panel of kept?.panels ?? []) panel.dispose();
    kept?.el.remove(); steps.delete(key);
    if (triggers.length === 0) return undefined;
    const el = doc.createElement('details'); const summary = doc.createElement('summary');
    summary.textContent = 'Which of its steps ask you'; el.append(summary);
    const entry = { starts, el, panels: [] as TriggerPreapprovalPanelMount[] };
    steps.set(key, entry);
    el.addEventListener('toggle', () => {
      if (!el.open || disposed || entry.panels.length > 0) return;
      entry.panels = triggers.map((trigger) => mountTriggerPreapprovalPanel({ host: el, trigger, callers, document: doc,
        ...(options.subscribe !== undefined ? { subscribe: options.subscribe } : {}) }));
    });
    // What runs without asking shows without a click (D-409 ruling 12).
    for (const trigger of triggers) support.show(el, trigger, { openWhenOn: true });
    return el;
  };
  const placeSteps = (): void => {
    for (const link of page?.goal.automations ?? []) {
      const key = goalAutomationKey(link.ref);
      const slot = Array.from(parts.automations.querySelectorAll<HTMLElement>(`[${GOAL_STEPS_SLOT_ATTR}]`)).find((one) => one.getAttribute(GOAL_STEPS_SLOT_ATTR) === key);
      if (slot === undefined) continue;
      const el = stepsOf(link.ref);
      if (el === undefined) slot.replaceChildren(); else if (el.parentElement !== slot) slot.replaceChildren(el);
    }
  };

  // ── The steps that wait (§5.11): the app's approvals, each drawn once and kept until it changes.
  const waitsTitle = doc.createElement('h3'); const waitsList = doc.createElement('ul');
  waitsTitle.tabIndex = -1; waitsList.className = 'goals-list';
  parts.waits.append(waitsTitle, waitsList);
  let asks: ReadonlyMap<string, ServerPendingAsk> | undefined;
  /** The approvals listed here once: one that is not any more was answered, here or elsewhere. */
  const listed = new Set<string>();
  const rows = new Map<string, { of: string; readonly el: HTMLElement; readonly from: HTMLElement; card: HTMLElement }>();
  const hiddenValues = createHiddenValues((args) => call('notification.askHiddenValues', args), () => { if (!disposed) paintWaits(); });
  const cardOf = (wait: GoalWaiting, previousCard: HTMLElement | undefined): HTMLElement => {
    const ask = asks?.get(wait.ask_id);
    if (ask === undefined) {
      const el = doc.createElement('div'); const text = doc.createElement('p'); const link = doc.createElement('a');
      text.textContent = wait.text; link.href = serializeShellRoute('approvals'); link.textContent = 'Answer it in Approvals';
      el.append(text, link);
      return el;
    }
    // Which goal it serves is said everywhere but on that goal's own page.
    const { goals: _goals, ...model } = ask, hidden = hiddenValues.of(ask);
    return renderPreapprovalAsk(doc, ask) ?? renderAskCard(doc, model, {
      ...hidden.handlers,
      onAnswer: (option_id, note) => panel.submitAnswer(ask.ask_id, option_id, note),
      onSecret: async (value, remember) => (await call('notification.giveSecret', { ask_id: ask.ask_id, value, remember }, { replay: false })).given,
    }, { ...hidden.options, ...(previousCard !== undefined ? { previousCard } : {}), ...heldAskChatLink(ask), ...aiAutomationAskLinks(ask), ...askEmailLinks(ask), ...heldBatchCallLinks(ask),
      showSessionGrantTerms: true });
  };
  const waitOf = (wait: GoalWaiting): HTMLElement => {
    const name = wait.automation === undefined ? undefined : page?.automations.find((one) => one.key === wait.automation)?.name;
    const since = goalDayWords(wait.since, now());
    const from = wait.automation === undefined ? `Recued’s own work, since ${since}` : name === undefined ? `Since ${since}` : `“${name}”, since ${since}`;
    const ask = asks?.get(wait.ask_id);
    const of = JSON.stringify(ask === undefined ? wait.text : [ask, hiddenValues.of(ask).options]); let row = rows.get(wait.ask_id);
    if (row === undefined) {
      row = { of, el: doc.createElement('li'), from: doc.createElement('p'), card: cardOf(wait, undefined) };
      row.el.setAttribute(GOAL_WAIT_ATTR, wait.ask_id); row.from.className = 'goal-wait-from'; row.el.append(row.from, row.card);
      rows.set(wait.ask_id, row);
    } else if (row.of !== of) {
      const card = cardOf(wait, row.card);
      if (card !== row.card) row.card.replaceWith(card);
      row.of = of; row.card = card;
    }
    row.from.textContent = from;
    return row.el;
  };
  const paintWaits = (): void => {
    const waits = (page?.waits ?? []).filter((wait) => asks === undefined || asks.has(wait.ask_id) || !listed.has(wait.ask_id));
    approvalsShown('goal', waits.map((wait) => wait.ask_id));
    const shown = waits.map(waitOf);
    const focused = waitsList.contains(doc.activeElement);
    for (const child of Array.from(waitsList.children)) if (!shown.includes(child as HTMLElement)) child.remove();
    // What stays keeps its place in the page, so a reason being typed keeps its cursor.
    shown.forEach((row, index) => { if (waitsList.children[index] !== row) waitsList.insertBefore(row, waitsList.children[index] ?? null); });
    for (const id of rows.keys()) if (!waits.some((wait) => wait.ask_id === id)) rows.delete(id);
    const since = waits[0]?.since;
    waitsTitle.textContent = goalWaitWords({ count: waits.length, ...(since !== undefined ? { since } : {}) }, now()).replace(/\.$/u, '');
    parts.waits.hidden = waits.length === 0;
    if (focused && !waitsList.contains(doc.activeElement)) (waits.length > 0 ? waitsTitle : heading())?.focus({ preventScroll: true });
  };

  const paint = (): void => {
    if (disposed || page === undefined) return;
    put('head', renderGoalHead(page, head, now()));
    put('ask', renderGoalAsk(page, now()));
    put('tell', renderGoalTell(page));
    for (const one of [...parts.ask.querySelectorAll('button'), ...parts.tell.querySelectorAll('button')]) one.setAttribute('aria-disabled', String(head.busy));
    put('number', renderGoalNumber(page, options.recipeName, now()));
    paintWaits();
    put('work', renderGoalWork(page, { busy: head.busy, ...onResult }, now()));
    put('automations', renderGoalAutomations(page, head.busy, now()));
    placeSteps();
    const first = trail.at(-1);
    put('trail', renderGoalTrail(trail.slice(0, lines), lines < trail.length || (first !== undefined && first.kind !== 'set'), readingOlder, now()));
    put('foot', renderGoalFoot(page, now()));
  };

  const read = async (): Promise<void> => {
    const turn = ++reads;
    try {
      const next = (await call('goals.get', { goal_id })).page;
      if (disposed || turn !== reads) return;
      const first = page === undefined;
      page = next;
      // The server sends the newest lines: those it no longer sends were read before, and are older than all of them.
      const sent = new Set(next.trail.map((entry) => entry.entry_id));
      trail = [...next.trail, ...trail.filter((entry) => !sent.has(entry.entry_id) && entry.at <= (next.trail.at(-1)?.at ?? 0))];
      notice.hidden = true; paint();
      if (first) options.opened();
    } catch (error) {
      const { copy, code, suppressible } = classifyRpcError(error);
      if (disposed || turn !== reads || suppressible) return;
      // What was read stays, with why it could not be read again; a goal deleted elsewhere has nothing left to show.
      notice.hidden = false; notice.textContent = copy;
      if (code === 'not_found') body.hidden = true;
    }
  };
  let soon: ReturnType<typeof setTimeout> | undefined;
  const readSoon = (): void => {
    if (disposed || soon !== undefined) return;
    soon = setTimeout(() => { soon = undefined; void read(); }, GOAL_REFRESH_MS);
  };

  const panel = mountAsksPanel({
    host: doc.createElement('div'), document: doc, headless: true,
    runList: () => call('notification.pending_asks', undefined),
    runSubmitAnswer: (args) => call('notification.submitAnswer', args, { replay: false }),
    ...(options.subscribe !== undefined ? { subscribe: options.subscribe } : {}),
    onChange: ({ phase, asks: open }) => {
      if (disposed || phase === 'loading') return;
      const before = asks; asks = new Map(open.map((ask) => [ask.ask_id, ask]));
      for (const id of asks.keys()) listed.add(id);
      paintWaits();
      // Another waits, or one was answered: whose it is, and which goal it serves, is the server's to say.
      if (before !== undefined && (before.size !== asks.size || [...asks.keys()].some((id) => !before.has(id)))) readSoon();
    },
  });

  /** One thing at a time; what fails is said by the goal's words. */
  const act = async (work: () => Promise<unknown>): Promise<void> => {
    if (head.busy || disposed) return;
    head = { busy: true, ...(head.asking !== undefined ? { asking: head.asking } : {}) }; paint();
    const done = options.beginWork(); let error: string | undefined;
    try { await work(); } catch (failure) { error = humanizeRpcError(failure); } finally { done(); }
    if (disposed) return;
    head = { busy: false, ...(error !== undefined ? { error } : {}) };
    paint();
  };
  const older = async (): Promise<void> => {
    lines += TRAIL_LINES;
    const last = trail.at(-1);
    if (last === undefined || last.kind === 'set' || lines <= trail.length || readingOlder) { paint(); return; }
    readingOlder = true; paint();
    try {
      const { trail: more } = await call('goals.trail', { goal_id, before: last.entry_id });
      trail = [...trail, ...more.filter((entry) => !trail.some((one) => one.entry_id === entry.entry_id))];
    } catch (error) { head = { ...head, error: humanizeRpcError(error) }; }
    readingOlder = false; paint();
  };
  const edit = (goal: Goal): void => {
    const close = (): void => {
      form?.dispose(); form = undefined; body.hidden = false;
      body.querySelector<HTMLElement>(`[${GOAL_ACTION_ATTR}="edit"]`)?.focus({ preventScroll: true });
    };
    form?.dispose();
    form = mountGoalForm(doc, { call, beginWork: options.beginWork, now, was: goal, cancelled: close, saved: () => { close(); void read(); } });
    body.hidden = true; host.append(form.host);
    form.host.querySelector<HTMLElement>('[data-goal-heading]')?.focus({ preventScroll: true });
  };

  /** What the owner does with something it prepared: take it, or delete it once they were asked. */
  const withResult = (does: string, result_id: string): void => {
    const to = (action: string): void => {
      Array.from(parts.work.querySelectorAll<HTMLElement>(`[${GOAL_ACTION_ATTR}="${action}"]`)).find((one) => one.getAttribute('value') === result_id)?.focus({ preventScroll: true });
    };
    if (does === 'ask-delete-result') { onResult = { deleting: result_id }; paint(); to('keep-result'); return; }
    if (does === 'keep-result') { onResult = {}; paint(); to('ask-delete-result'); return; }
    if (does === 'copy-result') {
      const result = page?.work?.results.find((one) => one.result_id === result_id);
      if (result === undefined) return;
      void (async () => {
        try { await doc.defaultView!.navigator.clipboard.writeText(goalResultCopied(result.text)); onResult = { copied: result_id }; }
        catch { head = { ...head, error: 'It could not be copied. Select its text and copy it.' }; }
        paint();
      })();
      return;
    }
    void act(async () => { await call('goals.remove_result', { goal_id, result_id }, { replay: false }); onResult = {}; await read(); });
  };

  host.addEventListener('click', (event) => {
    const control = (event.target as Element | null)?.closest?.(`[${GOAL_ACTION_ATTR}]`);
    const does = control?.getAttribute(GOAL_ACTION_ATTR);
    if (does === undefined || does === null || page === undefined || head.busy) return;
    const { goal } = page;
    const which = control?.getAttribute('value') ?? '';
    if (does.endsWith('-result')) { withResult(does, which); return; }
    if (does.endsWith('-automation')) {
      void act(async () => { await call('goals.keep_automation', { goal_id, automation: which, keep: does === 'keep-automation' }, { replay: false }); await read(); });
      return;
    }
    if (does === 'edit') edit(goal);
    else if (does === 'pause' || does === 'resume') void act(async () => { await call('goals.pause', { goal_id, revision: goal.revision, paused: does === 'pause' }, { replay: false }); await read(); });
    else if (does === 'go-on') void act(async () => { await call('goals.go_on', { goal_id, yes: true }, { replay: false }); await read(); });
    else if (does === 'older') void older();
    else if (does === 'ask-end' || does === 'ask-delete' || does === 'keep') {
      head = { busy: false, ...(does === 'keep' ? {} : { asking: does === 'ask-end' ? 'end' as const : 'delete' as const }) };
      paint();
      body.querySelector<HTMLElement>(`[${GOAL_ACTION_ATTR}="${does === 'keep' ? 'edit' : 'keep'}"]`)?.focus({ preventScroll: true });
    } else if (does === 'end') void act(async () => { await call('goals.end', { goal_id, revision: goal.revision }, { replay: false }); await read(); });
    else if (does === 'delete') void act(async () => { await call('goals.delete', { goal_id }, { replay: false }); options.closed(); });
  });
  host.addEventListener('submit', (event) => {
    const sent = event.target as HTMLFormElement;
    if (page !== undefined && sent.hasAttribute('data-goal-tell')) {
      event.preventDefault();
      const said = sent.querySelector('textarea')!; const text = said.value.trim();
      if (text === '') { said.focus(); return; }
      void act(async () => {
        await call('goals.tell', { goal_id, text }, { replay: false });
        said.value = ''; sent.querySelector('[role="status"]')!.textContent = 'Told. Its next turn reads it.';
        await read();
      });
      return;
    }
    if (page === undefined || !(sent.hasAttribute('data-goal-start') || sent.hasAttribute('data-goal-answer'))) return;
    event.preventDefault();
    const { goal } = page; const field = sent.querySelector<HTMLInputElement>('[name="value"]');
    const said = ((event as SubmitEvent).submitter as HTMLButtonElement | null)?.name === 'say' ? Number(((event as SubmitEvent).submitter as HTMLButtonElement).value)
      : field === null ? undefined : Number(field.value);
    const from = sent.querySelector<HTMLInputElement>('[name="count_from"]:is([type="hidden"], :checked)')?.value ?? '';
    void act(async () => {
      if (sent.hasAttribute('data-goal-start')) await call('goals.start', { goal_id, revision: goal.revision, ...(said !== undefined ? { value: said } : {}), ...(from !== '' ? { count_from: from } : {}) }, { replay: false });
      else if (said !== undefined) await call('goals.answer', { goal_id, value: said }, { replay: false });
      if (field !== null) field.value = '';
      await read();
    });
  });

  // What was told is said until something else is typed.
  parts.tell.addEventListener('input', () => { parts.tell.querySelector('[role="status"]')!.textContent = ''; });

  const stop = options.subscribe?.('goals_changed', (event) => { if (event.goal_id === goal_id) readSoon(); });
  void read();

  return {
    goal_id, host, refresh: read,
    aroundChanged: () => { if (page !== undefined) { put('number', renderGoalNumber(page, options.recipeName, now())); placeSteps(); } },
    draft: () => (form?.hasDraft() === true ? 'goal' : (parts.tell.querySelector('textarea')?.value.trim() ?? '') !== '' ? 'told' : undefined),
    pending: () => head.busy || form?.pending() === true || panel.hasInFlightWork() || [...steps.values()].some((one) => one.panels.some((each) => each.pending())),
    dispose: () => {
      disposed = true; stop?.(); clearTimeout(soon); panel.dispose(); form?.dispose(); hiddenValues.forget(); approvalsShown('goal', undefined);
      for (const one of steps.values()) for (const each of one.panels) each.dispose();
      host.remove();
    },
  };
};
