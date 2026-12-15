/** A passage the owner explicitly selected in a browser tab. */
export interface BridgeNoteClip {
  text: string;
  title: string;
  url: string;
}

export const BRIDGE_NOTE_CLIP_TEXT_MAX = 4_000;
export const BRIDGE_NOTE_CLIP_TITLE_MAX = 512;
const URL_MAX = 4_096;

export const BRIDGE_NOTE_CLIP_HASH_PREFIX = '#data/note/clip/';
export const isBridgeNoteClipId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/u.test(value);

export const parseBridgeNoteClipHash = (hash: string): string | undefined => {
  if (!hash.startsWith(BRIDGE_NOTE_CLIP_HASH_PREFIX)) return;
  const id = hash.slice(BRIDGE_NOTE_CLIP_HASH_PREFIX.length);
  return isBridgeNoteClipId(id) ? id : undefined;
};

/** Keep address secrets out of both the handoff and the saved citation. */
export const normalizeBridgeNoteClip = (value: unknown): BridgeNoteClip | undefined => {
  if (!value || typeof value !== 'object') return;
  const { text, title, url } = value as Partial<BridgeNoteClip>;
  if (typeof text !== 'string' || text.length > BRIDGE_NOTE_CLIP_TEXT_MAX || !text.trim()
    || typeof title !== 'string' || title.length > BRIDGE_NOTE_CLIP_TITLE_MAX
    || typeof url !== 'string' || url.length > URL_MAX) return;

  let source: URL;
  try { source = new URL(url); } catch { return; }
  if (source.protocol !== 'http:' && source.protocol !== 'https:') return;
  source.username = '';
  source.password = '';
  source.search = '';
  source.hash = '';
  if (source.href.length > URL_MAX) return;
  return { text, title: title.replace(/\s+/gu, ' ').trim() || source.hostname, url: source.href };
};
