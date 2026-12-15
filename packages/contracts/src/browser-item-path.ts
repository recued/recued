const blocked = new Set(['__proto__', 'constructor', 'prototype']);
export const BROWSER_ITEM_ARRAY_INDEX = /^\[(0|[1-9]\d*)\]/;

/** A property path, never JavaScript. Quoted keys are exact, including dots and
 * spaces. Literal numeric indexes work in dots or brackets. */
export const parseBrowserItemPath = (text: string, lookupProjection = false): string[] | undefined => {
  if (text.length > 1_024 || !text.startsWith('item')) return undefined;
  const parts: string[] = [];
  let at = 4;
  while (at < text.length) {
    if (lookupProjection && text.startsWith('?.', at)) at += text[at + 2] === '[' ? 2 : 1;
    let key: string;
    const bracketed = text[at] === '[';
    if ((bracketed || lookupProjection && text[at] === '.') && ['"', "'"].includes(text[at + 1] ?? '')) {
      const quote = text[++at]!; at++;
      let raw = '', closed = false;
      while (at < text.length) {
        const char = text[at++]!;
        if (char === quote) { closed = true; break; }
        if (char === '\\') {
          const escaped = text[at++];
          if (escaped !== quote && escaped !== '\\') return undefined;
          raw += escaped;
        } else raw += char;
      }
      if (!closed || bracketed && text[at++] !== ']') return undefined;
      key = raw;
    } else if (text[at] === '.') {
      const match = /^\.([A-Za-z0-9_]+)/.exec(text.slice(at));
      if (!match) return undefined;
      key = match[1]!; at += match[0].length;
    } else {
      const index = BROWSER_ITEM_ARRAY_INDEX.exec(text.slice(at));
      if (!index) return undefined;
      key = index[1]!;
      at += index[0].length;
    }
    if (!key.length || key.length > 160 || /[\u0000-\u001f]/.test(key) || blocked.has(key) || parts.length >= 32) return undefined;
    parts.push(key);
  }
  return parts;
};

export interface BrowserItemReference { start: number; end: number; path: string[]; quoted: boolean }
export const browserItemReferences = (text: string): BrowserItemReference[] | undefined => {
  const refs: BrowserItemReference[] = [];
  let from = 0;
  while (from < text.length) {
    const start = text.indexOf('{{', from);
    if (start < 0) return text.slice(from).includes('}}') ? undefined : refs;
    if (text.slice(from, start).includes('}}')) return undefined;
    const close = text.indexOf('}}', start + 2);
    if (close < 0) return undefined;
    const content = text.slice(start + 2, close).trim();
    const heading = /^item\.([\p{L}\p{N}_]+(?: +[\p{L}\p{N}_]+)+)$/u.exec(content)?.[1];
    // A direct spaced label uses the same exact key as bracket notation.
    const path = parseBrowserItemPath(content) ?? (heading === undefined ? undefined
      : parseBrowserItemPath('item[' + JSON.stringify(heading) + ']'));
    if (!path || refs.length >= 64) return undefined;
    refs.push({ start, end: close + 2, path, quoted: heading !== undefined || content.includes('[') });
    from = close + 2;
  }
  return refs;
};
