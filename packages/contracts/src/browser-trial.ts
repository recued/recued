/** D-402 slice C (2026-11-17) — "Try it": a draft recipe run once, for real, before it is saved, with
 *  every change asked about first (§8, ruling 8: "the first trial run asks before each change").
 *
 *  A change in a web page is asked about at the moment it would happen, on the live page: the batch
 *  describes the element as the page names it and shows the full text it would type, and waits. So
 *  a step on a page the batch itself opens, or after a step that moved the page, is asked about as
 *  plainly as the first one, and the draft runs exactly as it is written (§8.1 first had the trial
 *  split its Act calls where an ask made before the batch could not see the page; asking at the
 *  step needs no split, and keeps the run's results those of the recipe the owner saves, which its
 *  saved test is built from, §8.3). Any other change a step makes (an email, a file, a record) is
 *  held before its step as an owner's "always ask" action is, whatever would stand in for it. */

/** The ask kind a change in a trial is asked about under. */
export const BROWSER_TRIAL_ASK_KIND = 'browser_trial_step';
/** The two answers a trial's ask takes. */
export const BROWSER_TRIAL_DO_OPTION = 'browser_trial_do';
export const BROWSER_TRIAL_STOP_OPTION = 'browser_trial_stop';
/** How long a step waits for the owner's answer before the trial stops there. The batch's tabs, and
 *  what it has done, wait in place. */
export const BROWSER_TRIAL_WAIT_MS = 5 * 60_000;
/** The longest typed text an ask shows whole. */
export const BROWSER_TRIAL_MAX_TEXT_CHARS = 4_000;

/** What a change does, as its ask names it. */
import { BRIDGE_UPLOAD_MAX_FILES, readBrowserAuxiliaryButton, readBrowserClickPoint, readBrowserClickModifiers,
  type BrowserAuxiliaryButton, type BrowserClickPoint, type BrowserClickModifier } from './bridge.js';

export type BrowserTrialAction =
  | 'type' | 'pick' | 'click' | 'drag' | 'press' | 'wheel' | 'seek' | 'submit' | 'upload' | 'back' | 'reload' | 'close';

/** What a trial's ask asks about, as the card shows it. Never a secret: a password step's ask says
 *  which kind of secret it types, not the secret. */
export interface BrowserTrialPrompt {
  readonly action: BrowserTrialAction;
  /** The site, as the owner reads it: `en.wikipedia.org`. */
  readonly site: string;
  /** The page it happens on. */
  readonly url: string;
  /** The element, as the page names it at that moment. Absent for a step that names none. */
  readonly element?: { readonly role: string; readonly label: string };
  /** The whole text a step types, or the key it presses. */
  readonly text?: string;
  /** The kind of secret a step types (`password`), in place of any text. */
  readonly secret?: string;
  /** The file an upload puts into the page, by its name. */
  readonly file?: string;
  readonly files?: readonly string[];
  /** An explicit paste event or delivery to a drop area. */
  readonly delivery?: 'drop' | 'paste';
  /** The live label of a drag's destination. */
  readonly destination?: string;
  readonly drag_selection?: { readonly from: BrowserClickPoint; readonly to: BrowserClickPoint };
  readonly drag_modifiers?: readonly BrowserClickModifier[];
  /** The click step sends a single multi-click gesture. */
  readonly click_count?: 2 | 3;
  readonly click_button?: BrowserAuxiliaryButton;
  readonly click_point?: BrowserClickPoint;
  readonly click_modifiers?: readonly BrowserClickModifier[];
  /** Playback timestamp for a native media seek. */
  readonly at_seconds?: number;
  /** Seconds to observe the page for one generated file after the click. */
  readonly download_wait?: number;
  /** The typing sends the form it is in as well. */
  readonly submits?: true;
  /** The step's place in its batch: 2 of 5. */
  readonly step: number;
  readonly of: number;
  /** When the step stops waiting. */
  readonly expires_at: number;
}

// 2026-11-23 (the owner: "ditch that ask for try it") — opening a page, going to an address and a collect turning pages
//   are reads, so a trial asks before none of them: they left this list, and its sentences.
const ACTIONS: ReadonlySet<string> = new Set(['type', 'pick', 'click', 'drag', 'press', 'wheel', 'seek', 'submit', 'upload', 'back', 'reload',
  'close']);

/** A trial prompt read back from an ask's handler payload, or undefined for anything else. */
export const readBrowserTrialPrompt = (payload: unknown): BrowserTrialPrompt | undefined => {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const p = payload as Record<string, unknown>;
  if (typeof p.action !== 'string' || !ACTIONS.has(p.action) || typeof p.site !== 'string' || typeof p.url !== 'string'
    || typeof p.step !== 'number' || typeof p.of !== 'number' || typeof p.expires_at !== 'number') return undefined;
  const at = p.at_seconds;
  if (p.action === 'seek' && (typeof at !== 'number' || !Number.isFinite(at) || at < 0)) return undefined;
  const button = readBrowserAuxiliaryButton(p.click_button);
  if (p.click_button !== undefined && (p.action !== 'click' || button === undefined)) return undefined;
  const dragModifiers = readBrowserClickModifiers(p.drag_modifiers);
  if (p.drag_modifiers !== undefined && (p.action !== 'drag' || dragModifiers === undefined)) return undefined;
  const point = readBrowserClickPoint(p.click_point);
  if (p.click_point !== undefined && (p.action !== 'click' || point === undefined)) return undefined;
  const modifiers = readBrowserClickModifiers(p.click_modifiers);
  if (p.click_modifiers !== undefined && (p.action !== 'click' || modifiers === undefined)) return undefined;
  const drag = p.drag_selection as { from?: unknown; to?: unknown } | undefined;
  const from = readBrowserClickPoint(drag?.from), to = readBrowserClickPoint(drag?.to);
  if (p.drag_selection !== undefined && (p.action !== 'drag' || !from || !to)) return undefined;
  const element = p.element !== null && typeof p.element === 'object' && !Array.isArray(p.element)
    && typeof (p.element as Record<string, unknown>).role === 'string' && typeof (p.element as Record<string, unknown>).label === 'string'
    ? { role: (p.element as { role: string }).role, label: (p.element as { label: string }).label } : undefined;
  return { action: p.action as BrowserTrialAction, site: p.site, url: p.url, step: p.step, of: p.of, expires_at: p.expires_at,
    ...(p.action === 'seek' && typeof at === 'number' ? { at_seconds: at } : {}),
    ...(element !== undefined ? { element } : {}),
    ...(typeof p.text === 'string' ? { text: p.text } : {}),
    ...(typeof p.secret === 'string' ? { secret: p.secret } : {}),
    ...(typeof p.file === 'string' ? { file: p.file } : {}),
    ...(Array.isArray(p.files) && p.files.length <= BRIDGE_UPLOAD_MAX_FILES
      && p.files.every(file => typeof file === 'string') ? { files: p.files } : {}),
    ...(p.action === 'upload' && p.delivery === 'drop' ? { delivery: 'drop' as const } : {}),
    ...(p.action === 'type' && p.delivery === 'paste' ? { delivery: 'paste' as const } : {}),
    ...(typeof p.destination === 'string' ? { destination: p.destination } : {}),
    ...(from && to ? { drag_selection: { from, to } } : {}),
    ...(p.action === 'click' && (p.click_count === 2 || p.click_count === 3) ? { click_count: p.click_count } : {}),
    ...(button !== undefined ? { click_button: button } : {}),
    ...(dragModifiers !== undefined ? { drag_modifiers: dragModifiers } : {}),
    ...(point !== undefined ? { click_point: point } : {}),
    ...(modifiers !== undefined ? { click_modifiers: modifiers } : {}),
    ...(p.action === 'click' && typeof p.download_wait === 'number' && Number.isFinite(p.download_wait) && p.download_wait > 0
      ? { download_wait: p.download_wait } : {}),
    ...(p.submits === true ? { submits: true as const } : {}) };
};

/** The sentence a trial's ask puts to the owner: what the step will do, where, with what. */
export const browserTrialSentence = (prompt: BrowserTrialPrompt): string => {
  const element = prompt.element !== undefined
    ? `the ${prompt.element.role || 'element'}${prompt.element.label !== '' ? ` “${prompt.element.label}”` : ''}` : 'the page';
  const where = ` on ${prompt.url}`;
  const sends = prompt.submits === true ? ', then send the form' : '';
  switch (prompt.action) {
    case 'type': return prompt.secret !== undefined
      ? `Type your ${prompt.secret} into ${element}${sends}${where}.`
      : `${prompt.delivery === 'paste' ? 'Paste' : 'Type'} “${prompt.text ?? ''}” into ${element}${sends}${where}.`;
    case 'pick': return `Type “${prompt.text ?? ''}” into ${element} and pick its suggestion${sends}${where}.`;
    case 'click': {
      const verb = prompt.click_button === 'right' ? 'Right-click'
        : prompt.click_button === 'middle' ? 'Middle-click' : prompt.click_count === 3 ? 'Triple-click' : prompt.click_count === 2 ? 'Double-click' : 'Click';
      const point = prompt.click_point;
      const at = point === undefined ? '' : ` at (${point.x}, ${point.y}) CSS pixels from its top-left`;
      const held = prompt.click_modifiers ? ` while holding ${prompt.click_modifiers.join(' + ')}` : '';
      return prompt.download_wait === undefined ? `${verb} ${element}${at}${where}${held}.`
        : `${verb} ${element}${at}${where}${held} and wait up to ${prompt.download_wait} seconds to save its generated download.`;
    }
    case 'drag': {
      const range = prompt.drag_selection;
      const held = prompt.drag_modifiers ? ` while holding ${prompt.drag_modifiers.join(' + ')}` : '';
      return range ? `Drag within ${element} from (${range.from.x}, ${range.from.y}) to (${range.to.x}, ${range.to.y})${where}${held}.`
        : `Drag ${element} onto ${prompt.destination ?? 'the drop target'}${where}${held}.`;
    }
    case 'press': return `Press ${prompt.text ?? 'a key'} in ${element}${where}.`;
    case 'wheel': return `Use the mouse wheel ${prompt.text ?? 'once'} over ${element}${where}.`;
    case 'seek': return `Seek ${element} to ${prompt.at_seconds} seconds${where}.`;
    case 'submit': return `Send the form through ${element}${where}.`;
    case 'upload': {
      const files = prompt.files !== undefined ? `files ${prompt.files.map(name => `“${name}”`).join(', ')}`
        : `file${prompt.file !== undefined ? ` “${prompt.file}”` : ''}`;
      return prompt.delivery === 'drop' ? `Drop your ${files} onto ${element}${where}.` : `Put your ${files} into ${element}${where}.`;
    }
    case 'back': return `Go back from ${prompt.url}.`;
    case 'reload': return `Reload ${prompt.url}.`;
    case 'close': return `Close the tab showing ${prompt.url}.`;
  }
};

/** D-402 slice C — a trial run of the recipe as it stands in Kitchen, unsaved: run once for real in
 *  the owner's browser, every change asked about first (`recipe.try`). */
export interface RecipeTryRequest {
  /** The recipe as the editor holds it, which Kitchen's save checks pass. */
  recipe: unknown;
  config?: Record<string, unknown>;
  context?: Record<string, unknown>;
}
