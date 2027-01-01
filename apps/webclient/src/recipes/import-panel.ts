/** D-437 §4.9 — the imports of a recipe, on its page: how far one is, the one question before anything is saved, and what
 *  came of it. */
import { formatClientDateTime } from '@recued/ui-shared';
import {
  importCounts, importOutcome, importRecords as records,
  type ImportAct, type ImportExample, type ImportOnChanged, type ImportView,
} from '@recued/contracts';

import { readOnEvent } from '../realtime/read-on-event.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface RecipeImportCallers {
  readonly list: (args: { recipe_id: string }) => Promise<{ imports: ReadonlyArray<ImportView> }>;
  readonly act: (args: ImportAct) => Promise<{ import: ImportView }>;
}

type Does = ImportAct['do'];
export interface ImportCard {
  /** Where it is, without the numbers: what a screen reader is told once. */
  readonly state: string;
  readonly title: string;
  readonly lines: readonly string[];
  readonly bar?: { readonly done: number; readonly of: number };
  /** What can be pressed, the main one first. */
  readonly does: readonly Does[];
}

/** A shorter wait comes and goes with every part of a list, and is nothing to tell. */
const WAIT_WORTH_TELLING_MS = 10_000;

const at = (time: number, now: number): string => (new Date(time).toDateString() === new Date(now).toDateString()
  ? new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  : formatClientDateTime(time, { includeTimeZone: false }));

export const importCard = (one: ImportView, now: number): ImportCard => {
  const card = cardOf(one, now);
  return one.app === undefined ? card : { ...card, lines: [...card.lines, `Started by ${one.app}.`] };
};
const cardOf = (one: ImportView, now: number): ImportCard => {
  const from = one.from === undefined ? '' : ` from ${one.from}`, into = one.into ?? 'Recued', came = one.handed_in ? 'handed in' : 'read';
  const again: Does[] = one.handed_in ? [] : ['start_over'];   // there is no list to read once more
  const before = one.app === undefined ? 'Nothing is saved before you say yes.' : 'Nothing is saved before somebody says yes.';   // the app can say it too
  const whole = one.total !== undefined && one.total >= one.read ? one.total : undefined;
  const read = whole === undefined ? records(one.read) : `${one.read.toLocaleString('en-US')} of ${records(whole)}`;
  const saved = `${one.done.toLocaleString('en-US')} of ${records(one.to_save)}`;
  const bar = one.phase === 'saving' ? { bar: { done: one.done, of: one.to_save } }
    : one.phase === 'reading' && whole !== undefined ? { bar: { done: one.read, of: whole } } : {};

  if (one.ended_at !== undefined) {
    const state = one.phase === 'finished' ? 'Finished' : 'Cancelled';
    return { state, title: `${state}: ${at(one.ended_at, now)}`, lines: [importOutcome(one), ...(one.ended_because === undefined ? [] : [one.ended_because])], does: [] };
  }
  if (one.halted !== undefined) {
    const far = one.phase === 'saving' ? `${saved} saved.` : `${read} ${came}${from}. Nothing is saved yet.`;
    return one.halted.by === 'pause' ? { state: 'Paused', title: 'Paused', lines: [far], ...bar, does: ['resume', ...again, 'cancel'] }
      : { state: `Stopped: ${one.halted.reason ?? ''}`, title: 'The import stopped', lines: [one.halted.reason ?? 'It cannot go on.', far], ...bar, does: ['resume', ...again, 'cancel'] };
  }
  const waits = one.waiting !== undefined && one.waiting.until - now > WAIT_WORTH_TELLING_MS ? one.waiting : undefined;
  const working = (state: string, title: string, meanwhile: string): ImportCard => ({
    state: waits === undefined ? state : `${state}: it waits`, title, ...bar,
    lines: waits === undefined ? [meanwhile] : [waits.reason, `It goes on by itself at ${at(waits.until, now)}.`],
    does: waits === undefined ? ['pause', 'cancel'] : ['try_now', 'pause', 'cancel'],
  });
  switch (one.phase) {
    case 'adding': return { state: 'Coming in', title: `Handed in so far: ${read}`, does: ['cancel'],
      lines: [`It goes on when the next part is handed in.${one.into === undefined ? '' : ` ${before}`}`] };
    case 'comparing': return working('Comparing', `Comparing ${records(one.read)} with what is in ${into}`, before);
    case 'saving': return working('Saving', `Saving into ${into}: ${saved}`, 'It goes on by itself, also when you close this page.');
    case 'kept': return { state: 'Read', title: `${records(one.read)} read${from}`, does: ['cancel'],
      lines: [one.app === undefined ? 'This recipe names nothing to save them with.' : 'They wait for the app that began this import.'] };
    case 'review': return one.review?.again === true
      ? { state: 'Look at it once more', title: 'Look at these once more', lines: ['They changed after the yes, so they were left as they are.'], does: ['save', ...again, 'cancel'] }
      : { state: 'Ready to save', title: `Ready to save into ${into}`, lines: [`${records(one.read)} ${came}${from}. Nothing is saved yet.`], does: ['save', ...again, 'cancel'] };
    default: return working('Reading', `Reading${from}: ${read}`,
      `It goes on by itself, also when you close this page.${one.into === undefined ? '' : ` ${before}`}`);
  }
};

/** What the yes will do, on its button. */
export const saveLabel = ({ new: added, changed, can_take }: Pick<NonNullable<ImportView['review']>, 'new' | 'changed' | 'can_take'>, on_changed: ImportOnChanged): string => {
  const saves = added + (on_changed === 'take' && can_take ? changed : 0);
  return saves === 0 ? 'Finish and change nothing' : `Save ${records(saves)}`;
};

const valueWords = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
};
const shownOf = (what: string, shown: number, all: number): string => (shown < all ? `${what}, the first ${shown} of ${all.toLocaleString('en-US')}` : what);
const nameOf = (one: ImportExample): string => one.label ?? one.id;
export const exampleLine = (one: ImportExample): string => (one.state === 'refused' ? `${nameOf(one)}: ${one.reason ?? 'it cannot be saved'}`
  : `${nameOf(one)}: ${(one.changes ?? []).map(({ field, from, to }) => `${field.replaceAll('_', ' ')} ${valueWords(from)} → ${valueWords(to)}`).join(', ')}`);

type PlainPress = Exclude<Does, 'save'>;
const LABELS: Readonly<Record<PlainPress, string>> = {
  try_now: 'Try now', pause: 'Pause', resume: 'Resume', start_over: 'Start over', cancel: 'Cancel import',
};
/** Both throw away what was read, so each is asked once more. */
const askedAgain = (one: ImportView, what: PlainPress): string | undefined => {
  const stays = one.saved + one.updated > 0 ? ' What is saved stays.' : '';
  return what === 'start_over' ? `The list is read again from the start.${stays}`
    : what === 'cancel' ? `The ${records(one.read)} ${one.handed_in ? 'handed in' : 'read'} so far are dropped.${stays}` : undefined;
};
const EARLIER_SHOWN = 10;

export const RECIPE_IMPORTS_ATTR = 'data-recued-recipe-imports';
export const RECIPE_IMPORT_ATTR = 'data-recued-recipe-import';
export const RECIPE_IMPORT_DO_ATTR = 'data-recued-recipe-import-do';

export interface RecipeImportsMount {
  /** Read again. `show`: an import has just begun, so bring this section into view. */
  refresh(show?: 'show'): Promise<void>;
  /** Whether something pressed here is under way. */
  pending(): boolean;
  dispose(): void;
}

export const mountRecipeImports = (options: {
  readonly host: HTMLElement;
  readonly recipe_id: string;
  /** An app hands its list in with this recipe. */
  readonly handed_in?: boolean;
  readonly callers: RecipeImportCallers;
  readonly subscribe?: BroadcastSubscriber['on'];
  readonly document?: Document;
  readonly now?: () => number;
}): RecipeImportsMount => {
  const { host, recipe_id, callers } = options;
  const doc = options.document ?? host.ownerDocument, now = options.now ?? Date.now;
  const root = doc.createElement('div');
  root.setAttribute(RECIPE_IMPORTS_ATTR, '');
  root.tabIndex = -1; // focus waits here when the button it was on is gone
  host.appendChild(root);

  let imports: ReadonlyArray<ImportView> | undefined;
  let unread: string | null = null;
  let failed: { id: string; said: string } | null = null;
  let asking: { id: string; what: PlainPress } | null = null;
  let busy: string | null = null;
  let disposed = false;
  let focusNext: string | null = null;
  const chosen = new Map<string, ImportOnChanged>(), folds = new Map<string, boolean>();
  const controls = new Map<string, HTMLElement>();
  /** What is drawn, but for the numbers. While only those move, the nodes stay: a button that is replaced every second
   *  loses clicks. */
  let drawn: string | undefined;
  let renew: Array<() => void> = [];

  const el = (tag: string, className?: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (className !== undefined) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const status = el('p', 'ri-hidden');
  status.setAttribute('role', 'status');
  root.appendChild(status);

  const viewOf = (id: string): ImportView => imports!.find(({ import_id }) => import_id === id)!;
  const cardNow = (id: string): ImportCard => importCard(viewOf(id), now());
  const act = async (key: string, request: ImportAct): Promise<void> => {
    busy = key;
    failed = null;
    focusNext = key;
    render();
    try {
      const { import: after } = await callers.act(request);
      imports = imports?.map((one) => (one.import_id === after.import_id ? after : one));
    } catch (error) {
      failed = { id: request.import_id, said: humanizeRpcError(error) };
    }
    busy = null;
    asking = null;
    focusNext = key;
    await refresh();
  };
  const button = (key: string, what: Does, className: string, label: string, onClick: () => void): HTMLElement => {
    const node = el('button', `ri-button${className}`, busy === key ? 'Working…' : label) as HTMLButtonElement;
    node.type = 'button';
    node.setAttribute(RECIPE_IMPORT_DO_ATTR, what);
    if (busy !== null) node.setAttribute('aria-disabled', 'true');
    node.addEventListener('click', () => { if (busy === null) onClick(); });
    controls.set(key, node);
    return node;
  };
  const fold = (key: string, title: string, open: boolean, body: HTMLElement): HTMLElement => {
    const node = el('details', 'ri-fold') as HTMLDetailsElement;
    node.open = folds.get(key) ?? open;
    node.addEventListener('toggle', () => { folds.set(key, node.open); });
    node.appendChild(el('summary', undefined, title));
    node.appendChild(body);
    return node;
  };
  const listOf = (lines: readonly string[]): HTMLElement => {
    const list = el('ul', 'ri-list');
    for (const line of lines) list.appendChild(el('li', undefined, line));
    return list;
  };

  const drawReview = (one: ImportView, review: NonNullable<ImportView['review']>, card: HTMLElement): void => {
    const into = one.into ?? 'Recued', counts = el('dl', 'ri-counts');
    for (const [n, what] of [[review.new, 'New'], [review.changed, `Other values than in ${into}`], [review.same, 'There already'], [review.refused, 'Cannot be saved']] as const) {
      if (n === 0) continue;
      const pair = el('div');
      pair.appendChild(el('dt', undefined, what));
      pair.appendChild(el('dd', undefined, n.toLocaleString('en-US')));
      counts.appendChild(pair);
    }
    card.appendChild(counts);
    for (const warning of review.warnings) card.appendChild(el('p', 'ri-warning', warning));
    const fresh = review.examples.filter(({ state }) => state === 'new'), changed = review.examples.filter(({ state }) => state === 'changed');
    if (fresh.length > 0) card.appendChild(el('p', 'ri-line', `New, for example: ${fresh.map(nameOf).join(', ')}`));
    if (changed.length > 0) {
      card.appendChild(fold(`changed:${review.review_id}`, shownOf('What changed', changed.length, review.changed), true, listOf(changed.map(exampleLine))));
    }
    if (review.changed === 0) return;
    if (!review.can_take) {
      card.appendChild(el('p', 'ri-line', `The ones with other values stay as they are in ${into}.`));
      return;
    }
    const choice = el('fieldset', 'ri-choice');
    choice.appendChild(el('legend', undefined, `The ${records(review.changed)} with other values`));
    for (const [what, label] of [['keep', `Leave them as they are in ${into}`], ['take', `Take the values${one.from === undefined ? '' : ` from ${one.from}`}`]] as const) {
      const row = el('label'), box = doc.createElement('input');
      box.type = 'radio';
      box.name = `ri-${review.review_id}`;
      box.checked = (chosen.get(review.review_id) ?? 'keep') === what;
      box.addEventListener('change', () => { chosen.set(review.review_id, what); render(); });
      controls.set(`${one.import_id}:${what}`, box);
      row.appendChild(box);
      row.appendChild(el('span', undefined, label));
      choice.appendChild(row);
    }
    card.appendChild(choice);
  };

  const drawActions = (one: ImportView, does: readonly Does[]): HTMLElement => {
    const row = el('div', 'ri-actions'), id = one.import_id;
    if (asking?.id === id) {
      const { what } = asking, back = (): void => { asking = null; focusNext = `${id}:${what}`; render(); };
      row.appendChild(el('span', 'ri-line', askedAgain(one, what)));
      row.appendChild(button(`${id}:sure`, what, ' ri-button--danger', LABELS[what], () => { void act(`${id}:sure`, { import_id: id, do: what }); }));
      row.appendChild(button(`${id}:back`, what, '', 'Go back', back));
      return row;
    }
    for (const what of does) {
      const key = `${id}:${what}`;
      if (what === 'save') {
        const review = one.review!, on_changed = chosen.get(review.review_id) ?? 'keep';
        row.appendChild(button(key, what, ' ri-button--primary', saveLabel(review, on_changed), () => { void act(key, { import_id: id, do: 'save', review_id: review.review_id, on_changed }); }));
        continue;
      }
      row.appendChild(button(key, what, what === 'resume' ? ' ri-button--primary' : '', LABELS[what], () => {
        if (askedAgain(one, what) === undefined) { void act(key, { import_id: id, do: what }); return; }
        asking = { id, what };
        focusNext = `${id}:back`;
        render();
      }));
    }
    return row;
  };

  const drawCard = (one: ImportView): HTMLElement => {
    const id = one.import_id, card = el('section', 'ri-card'), now_ = cardNow(id);
    card.setAttribute(RECIPE_IMPORT_ATTR, id);
    const title = el('h3', 'ri-title', now_.title);
    card.appendChild(title);
    renew.push(() => { title.textContent = cardNow(id).title; });
    if (now_.bar !== undefined) {
      const bar = doc.createElement('progress');
      const move = (): void => { const { done, of } = cardNow(id).bar!; bar.max = of; bar.value = done; };
      bar.setAttribute('aria-label', now_.state);
      move();
      renew.push(move);
      card.appendChild(bar);
    }
    now_.lines.forEach((line, i) => {
      const node = el('p', 'ri-line', line);
      card.appendChild(node);
      renew.push(() => { node.textContent = cardNow(id).lines[i]!; });
    });
    if (one.review !== undefined) drawReview(one, one.review, card);
    if (one.problems.length > 0) {
      const not = one.review !== undefined ? 'What cannot be saved' : 'What was not saved', all = one.refused;
      card.appendChild(fold(`problems:${id}`, shownOf(not, one.problems.length, all), one.review !== undefined, listOf(one.problems.map(exampleLine))));
    }
    if (failed?.id === id) {
      const line = el('p', 'ri-error', failed.said);
      line.setAttribute('role', 'alert');
      card.appendChild(line);
    }
    if (now_.does.length > 0) card.appendChild(drawActions(one, now_.does));
    return card;
  };

  function render(): void {
    if (disposed || (imports === undefined && unread === null)) return;
    const all = imports ?? [], open = all.filter(({ ended_at }) => ended_at === undefined), over = all.filter(({ ended_at }) => ended_at !== undefined);
    // One that is under way comes first. With none, what came of the last one.
    const shown = open.length > 0 ? open : over.slice(0, 1), earlier = over.slice(open.length > 0 ? 0 : 1).slice(0, EARLIER_SHOWN);
    const states = shown.map(({ import_id }) => cardNow(import_id).state).join('. ');
    const shape = JSON.stringify([unread, failed, asking, busy, focusNext, earlier.map(({ import_id }) => import_id), shown.map((one) => {
      const { state, lines, bar, does } = cardNow(one.import_id);
      return [one.import_id, state, lines.length, bar !== undefined, does, one.review, one.problems, one.review && chosen.get(one.review.review_id)];
    })]);
    if (status.textContent !== states) status.textContent = states;
    if (shape === drawn) { for (const again of renew) again(); return; }
    drawn = shape;
    renew = [];
    const active = doc.activeElement as HTMLElement | null, pressed = focusNext !== null;
    const key = focusNext ?? [...controls].find(([, control]) => control === active)?.[0];
    const ours = active === null || active === doc.body || root.contains(active);
    controls.clear();
    while (root.firstChild) root.removeChild(root.firstChild);
    root.appendChild(status);
    if (unread !== null) {
      const line = el('p', 'ri-error', `Recued could not read this recipe's imports: ${unread}`);
      line.setAttribute('role', 'alert');
      root.appendChild(line);
    } else if (all.length === 0) {
      root.appendChild(el('p', 'ri-line', options.handed_in === true
        ? 'An app hands in a list with this recipe, one part after another. How far it is stands here, and what is new. Nothing is saved before somebody says yes.'
        : 'Import reads the whole list, however long it is, and shows you what is new. Nothing is saved before you say yes.'));
    }
    for (const one of shown) root.appendChild(drawCard(one));
    if (earlier.length > 0) root.appendChild(fold('earlier', 'Earlier imports', false, listOf(earlier.map((one) => `${at(one.ended_at!, now())}: ${importOutcome(one)}`))));
    focusNext = null;
    if (!ours || key === undefined) return;
    // What was pressed is often gone: its import's next button then. ⛔ Never the one that saves, and nothing but this
    // section when the button went by itself: an Enter meant for Pause would press what took its place.
    const next = pressed ? [...controls].find(([other]) => other.startsWith(key.slice(0, key.lastIndexOf(':') + 1)) && !other.endsWith(':save'))?.[1] : undefined;
    (controls.get(key) ?? next ?? root).focus({ preventScroll: true });
  }

  const refresh = async (show?: 'show'): Promise<void> => {
    try {
      imports = (await callers.list({ recipe_id })).imports;
      unread = null;
      if (asking !== null && !imports.some(({ import_id, ended_at }) => import_id === asking!.id && ended_at === undefined)) asking = null;
    } catch (error) {
      // A server from before imports has none.
      if (classifyRpcError(error).code === 'unknown_method') { host.hidden = true; return; }
      unread = humanizeRpcError(error);
    }
    if (disposed) return;
    render();
    if (show === 'show') { root.focus({ preventScroll: true }); root.scrollIntoView({ block: 'nearest' }); }
  };
  const again = readOnEvent(() => refresh());
  const stop = options.subscribe?.('import_changed', (event) => { if (event.recipe_id === recipe_id && busy === null) again(); });
  void refresh();

  return {
    refresh,
    pending: () => busy !== null,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stop?.();
      root.remove();
    },
  };
};

const own = `[${RECIPE_IMPORTS_ATTR}]`;
export const RECIPE_IMPORTS_STYLES = `
${own} { display: grid; gap: 14px; min-width: 0; }
${own}:focus-visible { outline: none; }
${own} .ri-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
${own} .ri-card { display: grid; gap: 10px; min-width: 0; }
${own} .ri-card + .ri-card { border-top: 1px solid var(--border-subtle); padding-top: 14px; }
${own} .ri-title { margin: 0; font-size: 16px; font-weight: 650; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
${own} progress { width: 100%; height: 8px; accent-color: var(--accent); }
${own} .ri-line { margin: 0; font-size: 13px; line-height: 1.45; color: var(--fg-muted); overflow-wrap: anywhere; }
${own} .ri-warning { margin: 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
${own} .ri-error { margin: 0; font-size: 13px; color: var(--danger); overflow-wrap: anywhere; }
${own} .ri-counts { display: grid; gap: 4px; margin: 0; font-size: 13px; }
${own} .ri-counts > div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--border-subtle); padding: 4px 0; }
${own} .ri-counts dt { min-width: 0; overflow-wrap: anywhere; }
${own} .ri-counts dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
${own} .ri-fold { min-width: 0; font-size: 13px; }
${own} .ri-fold > summary { cursor: pointer; padding: 4px 0; }
${own} .ri-list { display: grid; gap: 4px; margin: 4px 0 0; padding-left: 18px; line-height: 1.45; overflow-wrap: anywhere; }
${own} .ri-choice { display: grid; gap: 4px; min-width: 0; margin: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: 6px; font-size: 13px; }
${own} .ri-choice > legend { padding: 0 4px; font-weight: 600; }
${own} .ri-choice > label { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
${own} .ri-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
${own} .ri-actions > .ri-line { flex-basis: 100%; color: var(--fg); }
${own} .ri-button { min-height: 36px; padding: 7px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--fg); font: inherit; font-size: 13px; cursor: pointer; }
${own} .ri-button--primary { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
${own} .ri-button--danger { border-color: var(--danger); color: var(--danger); }
${own} .ri-button[aria-disabled="true"] { opacity: .65; cursor: default; }
@media (pointer: coarse) { ${own} .ri-button, ${own} .ri-choice > label { min-height: 44px; } }
`;
