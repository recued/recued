import { NOTE_TITLE_MAX } from '@recued/contracts';
import { createShareTargetDraftStore, type ShareDestination } from '../storage/share-target-draft.js';

export const SHARED_NOTE_HASH_PREFIX = '#data/note/share/';
export const SHARED_NOTE_TEXT_MAX = 100_000;
const SHARED_URL_MAX = 4096;

export type SharedNoteProblem = 'invalid' | 'too-long' | 'storage';
export type SharedNoteLaunch =
  | { readonly id: string; readonly occupied: boolean }
  | { readonly problem: SharedNoteProblem };

export const sharedNoteHash = (launch: SharedNoteLaunch): string => SHARED_NOTE_HASH_PREFIX + (
  'problem' in launch ? launch.problem : launch.id + (launch.occupied ? '/occupied' : '')
);

export const parseSharedNoteLaunch = (hash: string): SharedNoteLaunch | undefined => {
  if (!hash.startsWith(SHARED_NOTE_HASH_PREFIX)) return;
  const [id, state, ...rest] = hash.slice(SHARED_NOTE_HASH_PREFIX.length).split('/');
  if (rest.length || id === undefined) return;
  if (state === undefined && (id === 'invalid' || id === 'too-long' || id === 'storage')) return { problem: id };
  if (/^[0-9a-f-]{36}$/.test(id) && (state === undefined || state === 'occupied')) {
    return { id, occupied: state === 'occupied' };
  }
};

export interface SharedNoteEdits {
  readonly title: string;
  readonly text: string;
}

export interface SharedNoteContent extends SharedNoteEdits {
  readonly url?: string;
}

export interface SharedNoteAppendTarget {
  readonly id: string;
  readonly title: string;
  readonly revision: string;
}

export interface SharedNoteDraft extends SharedNoteContent {
  readonly id: string;
  readonly destination?: ShareDestination;
  /** Without a pending destination, the previous append needs a fresh review. */
  readonly appendTo?: SharedNoteAppendTarget;
}

export const createSharedNoteStore = (appScope: URL) => createShareTargetDraftStore<SharedNoteDraft>(
  'recued-shared-note:' + appScope.pathname, 'This shared item is no longer waiting.',
);
export type SharedNoteStore = ReturnType<typeof createSharedNoteStore>;

const webUrl = (value: string): string | undefined => {
  if (!/^https?:\/\//i.test(value) || value.length > SHARED_URL_MAX || /\s/u.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && url.href.length <= SHARED_URL_MAX) return url.href;
  } catch { /* Other shared text stays as text. */ }
};

export const sharedNoteBody = ({ text, url }: SharedNoteContent): string => {
  if (!url) return text;
  // Put the link before the text so Markdown in the share cannot swallow it.
  return 'Source: <' + url + '>' + (text.trim() ? '\n\n' + text : '');
};

export const readSharedNoteForm = (form: FormData): { content: SharedNoteContent } | { problem: SharedNoteProblem } => {
  const field = (key: string): string => {
    const value = form.get(key);
    return typeof value === 'string' ? value : '';
  };
  let text = field('text').replace(/\r\n?/gu, '\n');
  const suppliedUrl = field('url').trim();
  // Some share senders put the entire URL in the text field.
  const textUrl = webUrl(text.trim());
  const url = suppliedUrl ? webUrl(suppliedUrl) : textUrl;
  if (suppliedUrl && !url) return { problem: 'invalid' };
  if (url && textUrl === url) text = '';
  if (!url && !text.trim()) return { problem: 'invalid' };
  const titleLine = field('title').trim() || text.trim() || (url ? new URL(url).hostname : '');
  const title = titleLine.split(/[\r\n]/u, 1)[0]!.slice(0, NOTE_TITLE_MAX).replace(/[\uD800-\uDBFF]$/u, '');
  const content = { title, text, ...(url ? { url } : {}) };
  return sharedNoteBody(content).length > SHARED_NOTE_TEXT_MAX ? { problem: 'too-long' } : { content };
};
