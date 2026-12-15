/** D-410 slice 10, the digest's third step, its second part — on the Packs page, where the owner sets them, how many of
 *  the owner's own settings stand apart from Recued's proposals (spec §8; §3.4, 9; §3.8): the digest's own sentence
 *  ("You have set one action below Recued's proposal and turned off one of Recued's checks."), from the server's count
 *  (`collection.operation.countOwnerSettings`), read again each time the list shows.
 *
 *  Nothing when every one is as Recued proposes. A count that cannot be read says so, never as none. A server older
 *  than the count (`unknown_method`), or one that keeps none of the owner's settings (`not_configured`), shows nothing:
 *  there is nothing it could count. */
import { OWNER_SETTINGS_WORDS, ownerSettingsSaid, type OwnerSettingsCount } from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

/** On the line; its value is what it says: `said` (the count), `unreadable`, or empty while it says nothing. */
export const PACKS_OWNER_SETTINGS_ATTR = 'data-recued-packs-owner-settings';

export type OwnerSettingsCountCaller = () => Promise<OwnerSettingsCount>;

export interface OwnerSettingsLine {
  /** The line, hidden while it says nothing. */
  readonly element: HTMLElement;
  /** Reads the count again. A later read wins over an earlier one still on its way. */
  refresh(): Promise<void>;
  dispose(): void;
}

/** The codes of a server that has nothing it could count: the line leaves the page rather than say it could not. */
const NOTHING_TO_COUNT: ReadonlySet<string> = new Set(['unknown_method', 'not_configured']);

export const createOwnerSettingsLine = (doc: Document, count: OwnerSettingsCountCaller): OwnerSettingsLine => {
  const element = doc.createElement('p');
  element.className = 'packs-owner-settings';
  element.setAttribute(PACKS_OWNER_SETTINGS_ATTR, '');
  element.hidden = true;
  let latest = 0;
  let disposed = false;
  const show = (state: 'said' | 'unreadable' | '', text: string): void => {
    element.setAttribute(PACKS_OWNER_SETTINGS_ATTR, state);
    element.textContent = text;
    element.hidden = state === '';
  };
  return {
    element,
    refresh: async () => {
      const read = ++latest;
      let said: string | undefined;
      let unreadable = false;
      try {
        said = ownerSettingsSaid(await count());
      } catch (error) {
        unreadable = !NOTHING_TO_COUNT.has(classifyRpcError(error).code ?? '');
      }
      if (disposed || read !== latest) return;
      if (unreadable) show('unreadable', OWNER_SETTINGS_WORDS.unreadable);
      else show(said === undefined ? '' : 'said', said ?? '');
    },
    dispose: () => { disposed = true; },
  };
};
