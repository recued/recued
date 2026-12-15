/** D-410 slice 4b — an AI automation's What it does, on its dish's page (§17.3; ruling 13): every piece of it, as the
 *  server read them (`ai_automation.what_it_does`), each in a sentence with where it is set and whether it holds for
 *  every automation. It reads and sets nothing: each link goes to where its piece is set.
 *
 *  The server words every heading and line, so a newer server's show here as they are. A place this app knows is
 *  linked (`aiAutomationWhereHref`); any other is named by its words alone. A line the server could not read says so,
 *  and is marked as such, never shown as nothing set.
 *
 *  A panel that owns its DOM, as the page's log does: the page places its host in a slot on each repaint. Read again
 *  when its dish's settings change or the page opens again, and shortly after one of its cases changes (its log's
 *  counts). A server without the call says so once and is asked no more. */
import type {
  AiAutomationWhatItDoes, AiAutomationWhatItDoesRequest, AiAutomationWhatLine, AiAutomationWhereSet,
} from '@recued/contracts';

import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';
import { connectionsLaneAddress } from '../connections/connections-navigation.js';

/** On the panel: the dish's id. */
export const AI_AUTOMATION_WHAT_ATTR = 'data-recued-ai-automation-what';
/** On each line: `<section>:<key>`. Carries `data-unreadable` when the server could not read its piece. */
export const AI_AUTOMATION_WHAT_LINE_ATTR = 'data-recued-ai-automation-what-line';
/** On each line's link to where its piece is set: the place's kind. */
export const AI_AUTOMATION_WHAT_WHERE_ATTR = 'data-recued-ai-automation-what-where';
/** On the panel's Try again. */
export const AI_AUTOMATION_WHAT_AGAIN_ATTR = 'data-recued-ai-automation-what-again';

export const AI_AUTOMATION_WHAT_WORDS = {
  heading: 'What it does',
  lead: 'Every piece of it as it stands, and where each is set. Nothing here changes it.',
  reading: 'Reading what it does…',
  unavailable: 'What it does needs a newer Recued server. Update your server to see it.',
  failed: 'Could not read what it does',
  stale: 'What it does may be out of date',
  again: 'Try again',
  setIn: 'Set in',
  shared: 'For every automation',
} as const;

/** How long after one of its cases changes it is read again: the changes of one turn come together. */
export const AI_AUTOMATION_WHAT_AGAIN_MS = 400;

/** Where a piece is set, as an address in this app; undefined for a place it does not know. `lineHref`: where the
 *  automation's own line is (the Automation page, at its recipe); else the Automation page. */
export const aiAutomationWhereHref = (where: AiAutomationWhereSet, lineHref?: string): string | undefined => {
  switch (where.kind) {
    case 'automation_line': return lineHref ?? serializeShellRoute('automation');
    case 'ai_models': return serializeShellRoute('settings', 'ai-models');
    case 'notifications': return serializeShellRoute('settings', 'notifications');
    case 'automation':
      return typeof where.automation_id === 'string' && where.automation_id !== ''
        ? serializeShellRoute('automation', 'dishes', where.automation_id) : undefined;
    // D-410 slice 4b (9d) — a recipe's Always allow, where it is turned off.
    case 'contracts': return serializeShellRoute('contracts');
    // D-410 slice 10, step 4c-3 — "Your day" and Close the day, on Today's daily stream (`#today/stream`).
    case 'today': return serializeShellRoute('today', 'stream');
    // D-410 ruling 28 — an IMAP mailbox's sender check, pinned on its page in Connections → Mail.
    case 'connections_mail': return connectionsLaneAddress('mail').hash;
    default: return undefined;
  }
};

export interface AiAutomationWhatPanel {
  readonly dish_id: string;
  readonly host: HTMLElement;
  /** One of its cases changed: read again, after a short wait. */
  changed(): void;
  /** Read again now (its settings changed, or its page opened again). */
  refresh(): void;
  dispose(): void;
}

export const mountAiAutomationWhatPanel = (options: {
  readonly document: Document;
  readonly dish_id: string;
  readonly read: (request: AiAutomationWhatItDoesRequest) => Promise<AiAutomationWhatItDoes>;
  /** Where its line is, for the pieces set there. Absent: the Automation page. */
  readonly lineHref?: string;
  readonly againMs?: number;
}): AiAutomationWhatPanel => {
  const { dish_id } = options;
  const doc = options.document;
  const W = AI_AUTOMATION_WHAT_WORDS;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className !== undefined) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const host = node('section', 'automation-detail-section automation-ai-what');
  host.setAttribute(AI_AUTOMATION_WHAT_ATTR, dish_id);
  host.setAttribute('aria-label', W.heading);
  const heading = node('h3', undefined, W.heading);
  heading.tabIndex = -1;
  const lead = node('p', 'automation-ai-what-lead', W.lead);
  const status = node('p', 'automation-empty');
  status.setAttribute('role', 'status');
  const problem = node('div', 'automation-load-error');
  problem.setAttribute('role', 'alert');
  const problemText = node('span');
  const again = node('button', 'automation-button', W.again);
  again.type = 'button';
  again.setAttribute(AI_AUTOMATION_WHAT_AGAIN_ATTR, '');
  problem.append(problemText, again);
  const body = node('div', 'automation-ai-what-body');
  host.append(heading, lead, status, problem, body);

  let page: AiAutomationWhatItDoes | null = null;
  let painted = '';
  /** Each line's link to where its piece is set, by `<section>:<key>`: the owner on one is put back on it after a
   *  repaint. */
  let links = new Map<string, HTMLAnchorElement>();
  let reading = false;
  let failed: string | null = null;
  let unavailable = false;
  let againQueued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const lineOf = (section: string, line: AiAutomationWhatLine, made: Map<string, HTMLAnchorElement>): HTMLLIElement => {
    const id = `${section}:${line.key}`;
    const item = node('li', `automation-ai-what-line${line.unreadable === true ? ' automation-ai-what-line--unreadable' : ''}`);
    item.setAttribute(AI_AUTOMATION_WHAT_LINE_ATTR, id);
    if (line.unreadable === true) item.setAttribute('data-unreadable', '');
    item.appendChild(node('p', 'automation-ai-what-text', line.text));
    const where = line.where;
    if (where !== undefined || line.shared === true) {
      const meta = node('p', 'automation-ai-what-meta');
      if (where !== undefined) {
        const href = aiAutomationWhereHref(where, options.lineHref);
        meta.appendChild(node('span', undefined, `${W.setIn} `));
        if (href !== undefined) {
          const link = node('a', 'automation-ai-what-where', where.words);
          link.href = href;
          link.setAttribute(AI_AUTOMATION_WHAT_WHERE_ATTR, where.kind);
          made.set(id, link);
          meta.appendChild(link);
        } else {
          // A place this app does not know: named, not linked.
          meta.appendChild(node('span', undefined, where.words));
        }
      }
      if (line.shared === true) {
        meta.appendChild(node('span', 'automation-ai-what-shared', where !== undefined ? ` · ${W.shared}` : W.shared));
      }
      item.appendChild(meta);
    }
    return item;
  };

  /** The sections as the server said them, built again only when what it said changed: the owner's place on a link is
   *  kept by the line and the place it links to. */
  const paintBody = (): void => {
    const said = page === null ? '' : JSON.stringify(page.sections);
    if (said === painted) return;
    painted = said;
    const focusLine = [...links].find(([, link]) => link === doc.activeElement)?.[0];
    const made = new Map<string, HTMLAnchorElement>();
    body.textContent = '';
    for (const section of page?.sections ?? []) {
      const block = node('section', `automation-ai-what-section automation-ai-what-section--${section.key}`);
      block.setAttribute('data-section', section.key);
      const list = node('ul', 'automation-ai-what-lines');
      for (const line of section.lines) list.appendChild(lineOf(section.key, line, made));
      block.append(node('h4', undefined, section.title), list);
      body.appendChild(block);
    }
    links = made;
    // The owner on a link is put back on that line's link; one whose line is gone goes to the heading, never the top.
    if (focusLine !== undefined) (links.get(focusLine) ?? heading).focus({ preventScroll: true });
  };

  const show = (element: HTMLElement, on: boolean): void => { element.hidden = !on; };
  const paint = (): void => {
    if (disposed) return;
    const statusText = unavailable ? W.unavailable : page === null && reading ? W.reading : '';
    if (status.textContent !== statusText) status.textContent = statusText;
    show(status, statusText !== '');
    show(lead, !unavailable && page !== null);
    const problemWords = failed === null || unavailable ? '' : `${page === null ? W.failed : W.stale}: ${failed}`;
    if (problemText.textContent !== problemWords) problemText.textContent = problemWords;
    show(problem, problemWords !== '');
    if (reading) {
      again.setAttribute('aria-disabled', 'true');
      again.setAttribute('aria-busy', 'true');
    } else {
      again.removeAttribute('aria-disabled');
      again.removeAttribute('aria-busy');
    }
    if (unavailable) page = null;
    paintBody();
    show(body, !unavailable && page !== null);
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
      let fresh: AiAutomationWhatItDoes | undefined;
      let error: unknown;
      try {
        fresh = await options.read({ automation_id: dish_id });
      } catch (thrown) {
        error = thrown;
      }
      if (disposed) return;
      reading = false;
      if (fresh !== undefined) {
        failed = null;
        page = fresh;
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

  const onAgain = (): void => { if (!reading && failed !== null) read(); };
  again.addEventListener('click', onAgain);

  paint();
  read();

  return {
    dish_id,
    host,
    changed() {
      if (disposed || unavailable || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        read();
      }, options.againMs ?? AI_AUTOMATION_WHAT_AGAIN_MS);
    },
    refresh() { read(); },
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      again.removeEventListener('click', onAgain);
      host.remove();
    },
  };
};

export const AI_AUTOMATION_WHAT_STYLES = `
/* What it hides stays hidden: the route's own classes (its problem line's flex) would show it otherwise. */
.automation-ai-what [hidden] { display: none !important; }
.automation-ai-what-lead { margin: 0 0 12px; color: var(--muted); }
.automation-ai-what-body { display: grid; gap: 16px; min-width: 0; }
.automation-ai-what-section { min-width: 0; }
.automation-ai-what-section > h4 { margin: 0 0 6px; font-size: 13px; font-weight: 600; }
.automation-ai-what-lines { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.automation-ai-what-line { display: grid; gap: 2px; min-width: 0; padding-left: 10px; border-left: 2px solid var(--border); }
.automation-ai-what-section--missing .automation-ai-what-line { border-left-color: var(--danger); }
.automation-ai-what-line--unreadable { border-left-style: dashed; }
.automation-ai-what-text { margin: 0; overflow-wrap: anywhere; }
.automation-ai-what-meta { margin: 0; font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
.automation-ai-what-where { display: inline-flex; align-items: center; }
@media (max-width: 640px) {
  .automation-ai-what-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0 4px; }
  .automation-ai-what-where { min-height: 44px; }
}
`;
