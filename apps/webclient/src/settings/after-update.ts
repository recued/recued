/** D-446 — "After the update", at the top of Settings → Updates: what the last updates ask of this owner. The server says what
 *  concerns them; they tick it off. Nothing to look at, or a server that doesn't know the list: the section stays away. */

import type { AfterUpdateList, AfterUpdatePointView } from '@recued/contracts';

import { isShellAddress } from '../shell/route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const AFTER_UPDATE_ATTR = 'data-recued-after-update';
/** On each point, its id. */
export const AFTER_UPDATE_POINT_ATTR = 'data-recued-after-update-point';
/** How many of the owner's things are named before "and N more". */
const NAMED = 6;

export const AFTER_UPDATE_STYLES = `
[${AFTER_UPDATE_ATTR}] { display: flex; flex-direction: column; gap: 12px; margin-bottom: 20px; }
[${AFTER_UPDATE_ATTR}][hidden] { display: none; }
[${AFTER_UPDATE_ATTR}] :is(h3, h4, p, ul) { margin: 0; }
[${AFTER_UPDATE_ATTR}] h4 { font-size: 14px; font-weight: 650; }
[${AFTER_UPDATE_ATTR}] p { line-height: 1.5; max-width: 72ch; overflow-wrap: anywhere; }
[${AFTER_UPDATE_ATTR}] ul { display: flex; flex-direction: column; gap: 10px; padding: 0; list-style: none; }
[${AFTER_UPDATE_POINT_ATTR}] {
  display: flex; flex-direction: column; gap: 8px; padding: 14px 16px;
  border: 1px solid var(--border); border-radius: 10px; background: var(--surface-sunk);
}
.after-update-names { color: var(--muted); font-size: 13px; }
.after-update-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.after-update-actions a.rx-btn { padding-inline: 14px; text-decoration: none; }
[${AFTER_UPDATE_ATTR}] summary { cursor: pointer; color: var(--muted); }
[${AFTER_UPDATE_ATTR}] details ul { margin-top: 10px; }
`;

export interface MountAfterUpdateOptions {
  readonly host: HTMLElement;
  readonly document: Document;
  readonly list: () => Promise<AfterUpdateList>;
  readonly setDone: (args: { id: string; done: boolean }) => Promise<AfterUpdateList>;
  /** How many are still to look at, each time it is known. */
  readonly onOpen?: (open: number) => void;
}

export interface AfterUpdateMount {
  refresh(): Promise<void>;
}

export const mountAfterUpdate = ({ host, document: doc, list, setDone, onOpen }: MountAfterUpdateOptions): AfterUpdateMount => {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.textContent = text;
    if (className !== '') node.className = className;
    return node;
  };
  const section = el('section');
  section.setAttribute(AFTER_UPDATE_ATTR, '');
  section.hidden = true;
  const heading = el('h3', 'After the update');
  heading.setAttribute('tabindex', '-1');
  const failed = el('p');
  failed.setAttribute('role', 'alert');
  host.append(section);

  let shown = '';
  let doneOpen = false;
  /** The buttons as they stand, for the focus: of the points still to look at, and of those ticked off. */
  let buttons: Record<'open' | 'done', HTMLButtonElement[]> = { open: [], done: [] };

  const point = ({ id, title, text, names, open, done }: AfterUpdatePointView): HTMLElement => {
    const item = el('li');
    item.setAttribute(AFTER_UPDATE_POINT_ATTR, id);
    item.append(el('h4', title), el('p', text));
    if (names.length > 0) {
      const more = names.length - NAMED;
      item.append(el('p', `Yours: ${names.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`, 'after-update-names'));
    }
    const actions = el('div', '', 'after-update-actions');
    if (open !== undefined && isShellAddress(open.route)) {
      const link = el('a', open.label, 'rx-btn rx-btn-secondary');
      link.setAttribute('href', open.route);
      actions.append(link);
    }
    const mark = el('button', done ? 'Not done yet' : 'Done', `rx-btn ${done ? 'rx-btn-secondary' : 'rx-btn-primary'}`);
    mark.setAttribute('type', 'button');
    mark.setAttribute('aria-label', `${done ? 'Not done yet' : 'Done'}: ${title}`);
    mark.addEventListener('click', () => void change(id, !done, mark));
    buttons[done ? 'done' : 'open'].push(mark);
    actions.append(mark);
    item.append(actions);
    return item;
  };

  const show = (answer: AfterUpdateList): void => {
    failed.textContent = '';
    // Asked again with every look at the page: what has not changed stays, and with it the focus.
    const now = JSON.stringify(answer);
    if (now === shown) return;
    shown = now;
    buttons = { open: [], done: [] };
    const open = answer.points.filter(({ done }) => !done);
    const done = answer.points.filter((one) => one.done);
    const items = el('ul');
    items.append(...open.map(point));
    section.hidden = answer.points.length === 0;
    section.replaceChildren(heading, el('p', open.length === 0 ? 'You have looked at everything that concerns you.'
      : 'These concern what you have set up. Look at each, then tick it off. You find the update of a recipe in Recipes, under Discover, and '
        + 'that of a pack in Packs.'), failed, items);
    if (done.length > 0) {
      const box = el('details');
      box.open = doneOpen;
      box.addEventListener('toggle', () => { doneOpen = box.open; });
      const ticked = el('ul');
      ticked.append(...done.map(point));
      box.append(el('summary', `Done (${String(done.length)})`), ticked);
      section.append(box);
    }
    onOpen?.(open.length);
  };

  const change = async (id: string, done: boolean, pressed: HTMLButtonElement): Promise<void> => {
    const from = done ? 'open' : 'done', at = buttons[from].indexOf(pressed);
    pressed.disabled = true;
    try {
      show(await setDone({ id, done }));
      // The pressed button went with its point: go on with the one that took its place.
      (buttons[from][Math.min(at, buttons[from].length - 1)] ?? heading).focus();
    } catch (error) {
      pressed.disabled = false;
      failed.textContent = `Not saved. ${humanizeRpcError(error)}`;
    }
  };

  return {
    refresh: async () => {
      try {
        show(await list());
      } catch {
        // A server from before this list, or one that is away: what was shown stays.
      }
    },
  };
};
