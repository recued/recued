/** What an app did lately, on its contract's page (2026-12-24): each call it made, with its time, also the ones that asked
 *  the owner first and the ones that did not work. A lookup starts no run, so before this it was on no page of the app,
 *  though the guide says every call an app makes is written down.
 *
 *  Folded, with the newest one said in its line: the switches are what the page is for. Opened, it reads again, since no
 *  broadcast tells of a call. A server from before it answers `unknown_method`, and the block never shows. */

import { grantSwitchText, PRIMITIVE_GRANT_PREFIX, type AppCallView, type ContractCallsView } from '@recued/contracts';

import { classifyRpcError } from '../shell/rpc-error-copy.js';

/** `collection.contract.calls`. */
export type AppCallsCaller = (args: { contract_id: string; before?: { at: number; id: string } }) => Promise<ContractCallsView>;

export interface AppCallsBlockMount {
  readonly root: HTMLElement;
  whenLoaded(): Promise<void>;
  dispose(): void;
}

export const APP_CALLS_ATTR = 'data-recued-app-calls';

/** The tools of the server itself that no switch names. Each noted one has its words here, held by the test. */
const SERVER_TOOL_WORDS: Readonly<Record<string, string>> = {
  recued_listRecipes: 'List your recipes',
  recued_getRecipe: 'Read a recipe',
  recued_listIngredients: 'List what your packs can do',
  recued_runRecipe: 'Run a recipe',
  recued_saveRecipe: 'Save a recipe',
  recued_stopAllowing: 'Give up a permission of its own',
  recued_getAudit: 'Read your run history',
  recued_dataTimeline: 'Read what happened around a person or thing',
  recued_contactEngagementsList: 'Read what you had to do with a contact',
  recued_registryDescribe: 'Read which facts Recued works out',
  recued_enrichmentRead: 'Read a fact Recued worked out',
  recued_vectorSimilaritySearch: 'Search for something alike',
  recued_startJob: 'Start a job',
  recued_endJob: 'End a job',
  recued_peerAsk: 'Ask your Recued a question',
};

/** A call in the words its switch has, else a pack's or a recipe's own name spelled out. */
export const appCallWords = (target: string): string => {
  const known = grantSwitchText(`${PRIMITIVE_GRANT_PREFIX}${target}`)?.title ?? grantSwitchText(target)?.title
    ?? (Object.prototype.hasOwnProperty.call(SERVER_TOOL_WORDS, target) ? SERVER_TOOL_WORDS[target] : undefined);
  if (known !== undefined) return known;
  const parts = target.slice(target.lastIndexOf('/') + 1).split('.');
  const words = (parts.length > 2 ? parts.slice(1) : parts).join(' ').replace(/[-_]+/gu, ' ').trim();
  return words === '' ? target : words.charAt(0).toUpperCase() + words.slice(1);
};

/** The calls as they are listed: an app asks the same thing again and again, so repeats in a row are one line, with how
 *  many and the time of the newest. */
export const appCallLines = (calls: ReadonlyArray<AppCallView>): ReadonlyArray<{ readonly newest: AppCallView; readonly times: number }> => {
  const lines: Array<{ newest: AppCallView; times: number }> = [];
  for (const call of calls) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.newest.target === call.target && last.newest.outcome === call.outcome) last.times += 1;
    else lines.push({ newest: call, times: 1 });
  }
  return lines;
};

const OUTCOME_WORDS: Readonly<Record<AppCallView['outcome'], string>> = { ok: '', held: 'asked you first', failed: 'did not work' };

const timeWords = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const mountAppCallsBlock = (options: {
  readonly document: Document;
  readonly contractId: string;
  readonly read: AppCallsCaller;
}): AppCallsBlockMount => {
  const { document: doc, contractId, read } = options;
  const root = doc.createElement('section');
  root.setAttribute(APP_CALLS_ATTR, '');
  root.setAttribute('aria-label', 'What this app did lately');
  root.hidden = true;
  const none = doc.createElement('p');
  none.textContent = 'This app has not done anything here yet. Each thing it does or looks up is then listed here.';
  const fold = doc.createElement('details');
  const line = doc.createElement('summary');
  const title = doc.createElement('strong');
  title.textContent = 'What this app did lately';
  const newest = doc.createElement('span');
  line.append(title, newest);
  const list = doc.createElement('ol');
  const older = doc.createElement('button');
  older.type = 'button';
  older.textContent = 'Show older';
  const problem = doc.createElement('p');
  problem.setAttribute('role', 'alert');
  fold.append(line, list, older, problem);
  root.append(none, fold);

  let calls: ReadonlyArray<AppCallView> = [];
  let more = false;
  let failed: string | null = null;
  let disposed = false;
  let generation = 0;
  let loading: Promise<void> = Promise.resolve();

  const row = ({ newest: call, times }: { readonly newest: AppCallView; readonly times: number }): HTMLElement => {
    const item = doc.createElement('li');
    const at = doc.createElement('time');
    at.dateTime = new Date(call.at).toISOString();
    at.textContent = timeWords(call.at);
    const what = doc.createElement('span');
    const name = doc.createElement('span');
    name.textContent = appCallWords(call.target);
    // The exact name, for the owner who looks it up in the audit.
    name.title = call.target;
    const how = doc.createElement('em');
    how.textContent = [times > 1 ? `${String(times)} times` : '', OUTCOME_WORDS[call.outcome]].filter((words) => words !== '').join(', ');
    how.hidden = how.textContent === '';
    what.append(name, how);
    item.append(at, what);
    return item;
  };

  const render = (): void => {
    const latest = calls[0];
    none.hidden = latest !== undefined;
    fold.hidden = latest === undefined;
    newest.textContent = latest === undefined ? '' : `${appCallWords(latest.target)}, ${timeWords(latest.at)}`;
    list.replaceChildren(...appCallLines(calls).map(row));
    older.hidden = !more;
    problem.textContent = failed ?? '';
    problem.hidden = failed === null;
  };

  /** The newest ones, or with `before` the ones after the last shown. */
  const load = (before?: AppCallView): Promise<void> => {
    const mine = (generation += 1);
    older.disabled = true;
    loading = (async () => {
      try {
        const got = await read({ contract_id: contractId, ...(before !== undefined ? { before: { at: before.at, id: before.id } } : {}) });
        if (disposed || mine !== generation) return;
        calls = before === undefined ? got.calls : [...calls, ...got.calls];
        more = got.more;
        failed = null;
        root.hidden = false;
      } catch (error) {
        if (disposed || mine !== generation) return;
        const { copy, suppressible } = classifyRpcError(error);
        // Never read ⇒ nothing is said. Once shown, what stood here stays, with why it is not newer.
        if (!suppressible && !root.hidden) failed = `Recued could not read this: ${copy.replace(/^collection\.contract\.\w+: /u, '')}`;
      }
      older.disabled = false;
      render();
    })();
    return loading;
  };
  older.addEventListener('click', () => { void load(calls[calls.length - 1]); });
  fold.addEventListener('toggle', () => { if (fold.open) void load(); });
  void load();

  return { root, whenLoaded: () => loading, dispose: () => { disposed = true; root.remove(); } };
};

/** Self-scoped CSS for the page's one `<style>`. */
export const APP_CALLS_STYLES = `
[${APP_CALLS_ATTR}] {
  padding: clamp(12px, 2vw, 16px) clamp(14px, 2vw, 20px);
  border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 10px); background: var(--surface);
}
[${APP_CALLS_ATTR}] p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.5; }
[${APP_CALLS_ATTR}] summary { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 12px; min-height: 24px; cursor: pointer; }
[${APP_CALLS_ATTR}] summary::-webkit-details-marker { display: none; }
[${APP_CALLS_ATTR}] summary::after {
  content: ''; flex: none; width: 7px; height: 7px; margin: 0 4px 4px auto;
  border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
}
[${APP_CALLS_ATTR}] details[open] > summary::after { margin-bottom: -2px; transform: rotate(225deg); }
[${APP_CALLS_ATTR}] summary span { color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
[${APP_CALLS_ATTR}] ol { list-style: none; margin: 10px 0 0; padding: 0; }
[${APP_CALLS_ATTR}] li { display: flex; gap: 14px; padding: 8px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
[${APP_CALLS_ATTR}] li > span { display: flex; flex: 1 1 0; flex-wrap: wrap; gap: 0 10px; min-width: 0; }
[${APP_CALLS_ATTR}] time { flex: 0 0 auto; min-width: 11em; color: var(--muted); font-size: 13px; line-height: 1.6; }
[${APP_CALLS_ATTR}] em { color: var(--muted); font-style: normal; font-size: 13px; line-height: 1.6; }
[${APP_CALLS_ATTR}] button { min-height: 44px; margin-top: 8px; padding: 0 14px; font: inherit; color: inherit; background: none; border: 1px solid var(--border); border-radius: 8px; cursor: pointer; }
[${APP_CALLS_ATTR}] p[role=alert] { margin-top: 8px; color: var(--danger, #a11); }
[${APP_CALLS_ATTR}] [hidden] { display: none; }
`;
