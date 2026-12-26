/** D-410 slice 4b — an AI automation's log on its dish's page (§17.1; §17.2 item 6): each action its AI decided in its
 *  cases, newest first, a page at a time (`ai_automation.log.list`). Each entry says what it was, what became of it and
 *  when, which case it is from by its name, links to its case's Chat, and opens to why it ran, asked or was refused (the
 *  cell that decided it) and, in rehearsal, what each preset would have done, as the case's own items say it.
 *
 *  A panel that owns its DOM, as the page's other detail panels do: the page places its host in a slot on each
 *  repaint, so an open Why and the owner's focus survive the page's repaints, and the panel's own updates add and drop
 *  entries without rebuilding the ones still shown. Read again when the server says one of its cases changed (after a
 *  short wait, so a burst is one read); a newest page that reaches what is shown keeps the older pages below it. A
 *  server without the call says so once and is asked no more.
 *
 *  D-410 slice 10, the digest's third step, its third part (§17.1) — opened from a sentence of a digest's, it shows only
 *  what that sentence counted (`counted`): what went on its own, or the calls its grid refused, in the digest's span.
 *  It says so above the entries, with a link to its whole log. */
import {
  aiAutomationAskRows, aiAutomationPresetsRow,
  type AiAutomationLogCounted, type AiAutomationLogCursor, type AiAutomationLogEntry, type AiAutomationLogPage,
  type AiAutomationLogRequest,
} from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';

import { AI_ACTION_CORRECTION_STYLES, correctionControl, type CorrectAction } from './ai-automation-correction.js';
import { aiLogEntryLine, fillAiLogEntryAbout } from '../chat/ai-automation-case-bar.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeAiAutomationLogAddress, serializeChatSessionAddress } from '../shell/route.js';

/** On the panel: the dish's id. */
export const AI_AUTOMATION_LOG_ATTR = 'data-recued-ai-automation-log';
/** On its heading, which a link to the log focuses. */
export const AI_AUTOMATION_LOG_HEADING_ATTR = 'data-recued-ai-automation-log-heading';
/** On each entry: its id. */
export const AI_AUTOMATION_LOG_ENTRY_ATTR = 'data-recued-ai-automation-log-entry';
/** On the panel's two buttons: `more` reads the next older page; `again` reads again what failed. */
export const AI_AUTOMATION_LOG_CONTROL_ATTR = 'data-recued-ai-automation-log-control';
/** D-410 slice 10 — on the line saying what a digest counted, while the log shows only that: its kind. */
export const AI_AUTOMATION_LOG_COUNTED_ATTR = 'data-recued-ai-automation-log-counted';
/** …and on its link to the whole log. */
export const AI_AUTOMATION_LOG_WHOLE_ATTR = 'data-recued-ai-automation-log-whole';

export const AI_AUTOMATION_LOG_WORDS = {
  heading: 'Its log',
  lead: 'What its AI did in its cases, newest first.',
  reading: 'Reading its log…',
  none: 'Nothing yet: its AI has not acted in a case.',
  unavailable: 'Its log needs a newer Recued server. Update your server to see it.',
  more: 'Show older entries',
  readingMore: 'Reading older entries…',
  again: 'Try again',
  failed: { first: 'Could not read its log', more: 'Could not read older entries', again: 'Its log may be out of date' },
  /** D-410 slice 10 — what a digest counted, which the log shows alone; `when` is when the digest read it. */
  counted: (counted: AiAutomationLogCounted, when: string): string => {
    const span = counted.span === 'day' ? '24 hours' : '7 days';
    return counted.kind === 'on_its_own'
      ? `What it did on its own in the ${span} before ${when}, as your digest counted it.`
      : `The calls its grid refused in the ${span} before ${when}, as your digest counted them.`;
  },
  whole: 'Show its whole log',
  noneCounted: 'Its log no longer holds what your digest counted.',
} as const;

/** When a digest read what it counted, as each entry below says when it was decided, so the two compare. */
const digestTime = (at: number): string => formatClientDateTime(at, { includeSeconds: false });

/** How long after a change the log is read again: the changes of one turn come together. */
export const AI_AUTOMATION_LOG_AGAIN_MS = 400;

type Read = 'first' | 'more' | 'again';

interface Shown {
  readonly entries: readonly AiAutomationLogEntry[];
  readonly next_cursor?: AiAutomationLogCursor;
}

/** The newest page laid over what is shown: its entries replace the ones it holds (what became of an ask changes),
 *  and the older pages stay below it when it reaches them. One that does not reach them (more came than a page
 *  holds) is shown alone, from where it ends; one that is the whole log is all of it. */
export const aiAutomationLogLaidOver = (shown: Shown, fresh: AiAutomationLogPage): Shown => {
  const last = fresh.entries.at(-1);
  if (fresh.next_cursor === undefined || last === undefined) return { entries: [...fresh.entries] };
  const at = shown.entries.findIndex((entry) => entry.action_id === last.action_id);
  if (at < 0) return { entries: [...fresh.entries], next_cursor: fresh.next_cursor };
  const fresher = new Set(fresh.entries.map((entry) => entry.action_id));
  return {
    entries: [...fresh.entries, ...shown.entries.slice(at + 1).filter((entry) => !fresher.has(entry.action_id))],
    ...(shown.next_cursor !== undefined ? { next_cursor: shown.next_cursor } : {}),
  };
};

/** An older page below what is shown, without what is shown already (a page read after its start was deleted starts at
 *  the top of that millisecond). */
export const aiAutomationLogBelow = (shown: Shown, older: AiAutomationLogPage): Shown => {
  const have = new Set(shown.entries.map((entry) => entry.action_id));
  return {
    entries: [...shown.entries, ...older.entries.filter((entry) => !have.has(entry.action_id))],
    ...(older.next_cursor !== undefined ? { next_cursor: older.next_cursor } : {}),
  };
};

export interface AiAutomationLogPanel {
  readonly dish_id: string;
  readonly host: HTMLElement;
  /** The server said one of its cases changed: read the newest page again, after a short wait. */
  changed(): void;
  /** Read the newest page again now (its page opened again). */
  refresh(): void;
  /** Move the owner to it, as a link to the log does. */
  focusHeading(): void;
  dispose(): void;
}

export const mountAiAutomationLogPanel = (options: {
  readonly document: Document;
  readonly dish_id: string;
  readonly read: (request: AiAutomationLogRequest) => Promise<AiAutomationLogPage>;
  readonly correct?: CorrectAction;
  readonly review?: (grid: import('@recued/contracts').GridDecision) => void;
  readonly againMs?: number;
  /** D-410 slice 10 — show only what a digest counted of it. */
  readonly counted?: AiAutomationLogCounted;
  /** How a time is said; the owner's locale by default. */
  readonly formatTime?: (at: number) => string;
}): AiAutomationLogPanel => {
  const { dish_id, counted } = options;
  const doc = options.document;
  const W = AI_AUTOMATION_LOG_WORDS;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className !== undefined) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (control: 'more' | 'again', text: string): HTMLButtonElement => {
    const element = node('button', 'automation-button', text);
    element.type = 'button';
    element.setAttribute(AI_AUTOMATION_LOG_CONTROL_ATTR, control);
    return element;
  };

  const host = node('section', 'automation-detail-section automation-ai-log');
  host.setAttribute(AI_AUTOMATION_LOG_ATTR, dish_id);
  host.setAttribute('aria-label', W.heading);
  const heading = node('h3', undefined, W.heading);
  heading.tabIndex = -1;
  heading.setAttribute(AI_AUTOMATION_LOG_HEADING_ATTR, '');
  const lead = node('p', 'automation-ai-log-lead', W.lead);
  // D-410 slice 10 — what a digest counted, which it shows alone, and the way to all of it.
  const countedLine = node('p', 'automation-ai-log-counted');
  if (counted !== undefined) {
    countedLine.setAttribute(AI_AUTOMATION_LOG_COUNTED_ATTR, counted.kind);
    const whole = node('a', undefined, `${W.whole} `);
    whole.href = serializeAiAutomationLogAddress(dish_id);
    whole.setAttribute(AI_AUTOMATION_LOG_WHOLE_ATTR, '');
    const arrow = node('span', undefined, '→');
    arrow.setAttribute('aria-hidden', 'true');
    whole.appendChild(arrow);
    countedLine.append(node('span', undefined, `${W.counted(counted, (options.formatTime ?? digestTime)(counted.at))} `), whole);
  }
  const alertLine = node('p', 'automation-ai-note');
  alertLine.hidden = true;
  const status = node('p', 'automation-empty');
  status.setAttribute('role', 'status');
  const problem = node('div', 'automation-load-error');
  problem.setAttribute('role', 'alert');
  const problemText = node('span');
  const again = button('again', W.again);
  problem.append(problemText, again);
  const list = node('ol', 'automation-ai-log-list');
  const moreLine = node('p', 'automation-ai-log-more');
  const more = button('more', W.more);
  moreLine.appendChild(more);
  host.append(heading, lead, countedLine, alertLine, status, problem, list, moreLine);

  let shown: Shown | null = null;
  let reading: Read | null = null;
  let failed: { readonly read: Read; readonly message: string } | null = null;
  let unavailable = false;
  let againQueued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  interface Item {
    readonly element: HTMLLIElement;
    readonly what: HTMLElement;
    readonly rest: HTMLElement;
    readonly about: HTMLElement;
    readonly link: HTMLAnchorElement | undefined;
    readonly summary: HTMLElement | undefined;
    said: string;
    correction?: HTMLElement | undefined;
    stamp?: string;
  }
  const items = new Map<string, Item>();

  /** An entry's line, as the case's own items say it: what it was, what became of it, when; and which case it is from. */
  const fill = (item: Item, entry: AiAutomationLogEntry): void => {
    const line = aiLogEntryLine(entry);
    const { said } = line;
    const stamp = JSON.stringify([entry.outcome, entry.corrected_at]);
    if (item.stamp !== stamp) {
      item.stamp = stamp;
      const focused = item.correction?.contains(doc.activeElement);
      item.correction?.remove();
      item.correction = correctionControl(doc, dish_id, entry, said,
        { surface: 'log', correct: options.correct, review: options.review });
      if (item.correction) item.element.appendChild(item.correction);
      if (focused) ((item.correction?.firstElementChild as HTMLElement | null) ?? item.correction ?? item.element).focus();
    }
    if (item.said === said) return;
    item.said = said;
    item.what.textContent = line.what;
    item.rest.textContent = line.rest;
    fillAiLogEntryAbout(doc, item.about, line.about);
    item.link?.setAttribute('aria-label', `Its case: ${said}`);
    item.summary?.setAttribute('aria-label', `Why: ${said}`);
  };
  const make = (entry: AiAutomationLogEntry): Item => {
    const element = node('li', 'automation-ai-log-entry');
    element.setAttribute(AI_AUTOMATION_LOG_ENTRY_ATTR, entry.action_id);
    element.tabIndex = -1;
    const head = node('p', 'automation-ai-log-head');
    const what = node('strong');
    const rest = node('span', 'automation-ai-log-rest');
    head.append(what, rest);
    const about = node('p', 'automation-ai-log-about');
    element.append(head, about);
    let link: HTMLAnchorElement | undefined;
    if (entry.chat_session_id !== null) {
      link = node('a', 'automation-ai-log-case', 'Its case ');
      link.href = serializeChatSessionAddress({ sessionId: entry.chat_session_id });
      const arrow = node('span', undefined, '→');
      arrow.setAttribute('aria-hidden', 'true');
      link.appendChild(arrow);
      element.appendChild(link);
    }
    // Why it ran, asked or was refused (the cell that decided it), and in rehearsal what each preset would have done.
    let summary: HTMLElement | undefined;
    if (entry.grid !== undefined) {
      const presets = aiAutomationPresetsRow(entry.grid);
      const rows = [...aiAutomationAskRows(entry.grid, { inCase: false }), ...(presets !== undefined ? [presets] : [])];
      const why = node('details', 'automation-ai-log-why');
      summary = node('summary', undefined, 'Why');
      why.appendChild(summary);
      const facts = node('dl');
      for (const row of rows) {
        const pair = node('div');
        pair.append(node('dt', undefined, row.label), node('dd', undefined, row.value));
        facts.appendChild(pair);
      }
      why.appendChild(facts);
      element.appendChild(why);
    }
    const item: Item = { element, what, rest, about, link, summary, said: '' };
    fill(item, entry);
    return item;
  };
  /** The list as `entries` says, newest first: new entries go in where they belong and gone ones go, and an entry still
   *  shown keeps its element (its open Why, and the owner's focus in it). */
  const sync = (entries: readonly AiAutomationLogEntry[]): void => {
    const wanted = new Set(entries.map((entry) => entry.action_id));
    for (const [id, item] of items) {
      if (!wanted.has(id)) { item.element.remove(); items.delete(id); }
    }
    let next: Element | null = list.firstElementChild;
    for (const entry of entries) {
      const have = items.get(entry.action_id);
      if (have === undefined) {
        const item = make(entry);
        items.set(entry.action_id, item);
        list.insertBefore(item.element, next);
        continue;
      }
      if (have.element !== next) list.insertBefore(have.element, next);
      fill(have, entry);
      next = have.element.nextElementSibling;
    }
  };
  const show = (element: HTMLElement, on: boolean): void => { element.hidden = !on; };
  const paint = (): void => {
    if (disposed) return;
    const entries = shown?.entries ?? [];
    const statusText = unavailable ? W.unavailable
      : shown === null ? (reading !== null ? W.reading : '')
        : entries.length === 0 ? (counted !== undefined ? W.noneCounted : W.none) : '';
    if (status.textContent !== statusText) status.textContent = statusText;
    show(status, statusText !== '');
    show(lead, !unavailable && entries.length > 0 && counted === undefined);
    // Said while it shows only what was counted: also when a read fails, so the way to all of it stays.
    show(countedLine, !unavailable && counted !== undefined);
    const problemWords = failed === null || unavailable ? '' : `${W.failed[failed.read]}: ${failed.message}`;
    if (problemText.textContent !== problemWords) problemText.textContent = problemWords;
    show(problem, problemWords !== '');
    for (const control of [again, more]) {
      if (reading !== null) {
        control.setAttribute('aria-disabled', 'true');
        control.setAttribute('aria-busy', 'true');
      } else {
        control.removeAttribute('aria-disabled');
        control.removeAttribute('aria-busy');
      }
    }
    sync(unavailable ? [] : entries);
    show(list, !unavailable && entries.length > 0);
    const moreWords = reading === 'more' ? W.readingMore : W.more;
    if (more.textContent !== moreWords) more.textContent = moreWords;
    // A failed older page is read again from its Try again.
    show(moreLine, !unavailable && shown?.next_cursor !== undefined && failed?.read !== 'more');
  };

  const read = (wanted: Read): void => {
    if (disposed || unavailable) return;
    if (reading !== null) {
      if (wanted === 'again') againQueued = true;
      return;
    }
    const kind: Read = shown === null ? 'first' : wanted;
    const cursor = kind === 'more' ? shown?.next_cursor : undefined;
    if (kind === 'more' && cursor === undefined) return;
    // The owner on one of its buttons is kept on the panel when that button goes: never dropped to the page's top.
    const owned = doc.activeElement === more || doc.activeElement === again;
    reading = kind;
    paint();
    void (async () => {
      let page: AiAutomationLogPage | undefined;
      let error: unknown;
      try {
        page = await options.read({
          automation_id: dish_id, ...(counted !== undefined ? { counted } : {}), ...(cursor !== undefined ? { cursor } : {}),
        });
      } catch (thrown) {
        error = thrown;
      }
      if (disposed) return;
      reading = null;
      let firstNew: string | undefined;
      if (page !== undefined) {
        failed = null;
        if (kind !== 'more') {
          const alert = page.refusal_alert;
          alertLine.hidden = !alert;
          alertLine.textContent = alert ? `In the hour ending ${(options.formatTime ?? digestTime)(alert.at)}, Recued blocked`
            + ` ${alert.count} attempts to use records that belonged to someone else. The previous 30-day high was`
            + ` ${alert.previous_peak} in an hour.` : '';
        }
        if (shown === null || kind === 'first') {
          shown = { entries: [...page.entries], ...(page.next_cursor !== undefined ? { next_cursor: page.next_cursor } : {}) };
        } else if (kind === 'more') {
          const before = new Set(shown.entries.map((entry) => entry.action_id));
          shown = aiAutomationLogBelow(shown, page);
          firstNew = shown.entries.find((entry) => !before.has(entry.action_id))?.action_id;
        } else {
          shown = aiAutomationLogLaidOver(shown, page);
        }
      } else {
        const classified = classifyRpcError(error);
        if (classified.code === 'unknown_method') unavailable = true;
        else failed = { read: kind, message: classified.copy };
      }
      paint();
      // Who read older entries goes on to the first of them; a read that failed keeps them on its Try again.
      if (owned && (doc.activeElement === more || doc.activeElement === again || doc.activeElement === doc.body)) {
        const target = firstNew !== undefined ? items.get(firstNew)?.element
          : !problem.hidden ? again
            : !moreLine.hidden && kind === 'more' ? more : heading;
        target?.focus({ preventScroll: false });
      }
      if (againQueued) {
        againQueued = false;
        read('again');
      }
    })();
  };

  const onMore = (): void => { if (reading === null) read('more'); };
  const onAgain = (): void => { if (reading === null && failed !== null) read(failed.read); };
  more.addEventListener('click', onMore);
  again.addEventListener('click', onAgain);

  paint();
  read('first');

  return {
    dish_id,
    host,
    changed() {
      if (disposed || unavailable || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        read('again');
      }, options.againMs ?? AI_AUTOMATION_LOG_AGAIN_MS);
    },
    refresh() { read('again'); },
    focusHeading() { heading.focus({ preventScroll: false }); },
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      more.removeEventListener('click', onMore);
      again.removeEventListener('click', onAgain);
      host.remove();
    },
  };
};

export const AI_AUTOMATION_LOG_STYLES = `
${AI_ACTION_CORRECTION_STYLES}
/* What it hides stays hidden: the route's own classes (its problem line's flex) would show it otherwise. */
.automation-ai-log [hidden] { display: none !important; }
.automation-ai-log-lead { margin: 0 0 12px; color: var(--muted); }
/* D-410 slice 10 — what a digest counted, which it shows alone, with the way to all of it. */
.automation-ai-log-counted { margin: 0 0 12px; overflow-wrap: anywhere; }
/* The page's own link size, as "Its case" has; its arrow kept apart as there. */
.automation-ai-log-counted > a { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.automation-ai-log-list { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.automation-ai-log-entry { display: grid; gap: 4px; padding: 10px 0 0; border-top: 1px solid var(--border); }
.automation-ai-log-entry:first-child { padding-top: 0; border-top: 0; }
.automation-ai-log-head, .automation-ai-log-about { margin: 0; overflow-wrap: anywhere; }
.automation-ai-log-rest { color: var(--muted); }
/* A flex row, so its arrow keeps its space (a flex item drops the text's own). */
.automation-ai-log-case { justify-self: start; display: inline-flex; align-items: center; gap: 4px; font-size: 13px; }
.automation-ai-log-why > summary { cursor: pointer; font-size: 13px; }
.automation-ai-log-why > dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 12px; margin: 6px 0 0; }
.automation-ai-log-why > dl > div { display: contents; }
.automation-ai-log-why dt { color: var(--muted); }
.automation-ai-log-why dd { margin: 0; overflow-wrap: anywhere; }
.automation-ai-log-more { margin: 12px 0 0; }
@media (max-width: 640px) {
  .automation-ai-log-case { min-height: 44px; }
  /* Its own row: a 44px link inside the sentence would open a gap between two of its lines. */
  .automation-ai-log-counted > a { display: flex; width: fit-content; align-items: center; min-height: 44px; }
  /* Still a list item, so it keeps its open-or-closed marker. */
  .automation-ai-log-why > summary { display: list-item; box-sizing: border-box; min-height: 44px; padding: 12px 0; }
  .automation-ai-log-why > dl { grid-template-columns: minmax(0, 1fr); gap: 0 12px; }
  .automation-ai-log-why dd { margin-bottom: 6px; }
}
`;
