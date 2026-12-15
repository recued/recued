import { parseInspectHtml, type OutlineElement } from './page-outline.js';

export interface BrowserFrameOwner {
  readonly name?: string;
  readonly src?: string;
}

const MAX_DEPTH = 8;
const attr = (element: OutlineElement, key: string): string | undefined => {
  const value = element.attrs[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};
export const isBrowserFrameOwner = (element: OutlineElement): boolean =>
  element.tag === 'iframe' || element.tag === 'frame' || element.tag === 'object' || element.tag === 'embed';
const pageAddress = (value: string | undefined): string | undefined => {
  if (!value || value.length > 2_048 || value.includes('{{')) return undefined;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    url.hash = '';
    return url.href;
  } catch { return undefined; }
};
const nameOf = (value: unknown): string | undefined => typeof value === 'string' && value.length <= 160
  && value.trim() && !value.includes('{{') ? value.trim() : undefined;
const ownerOf = (element: OutlineElement): BrowserFrameOwner => {
  const name = nameOf(attr(element, 'title') ?? attr(element, 'name') ?? attr(element, 'data-recued-frame-document-title'));
  const src = pageAddress(attr(element, 'src'));
  return { ...(name !== undefined ? { name } : {}), ...(src !== undefined ? { src } : {}) };
};

/** Find frame owners in this document. Each frame's content is a separate document. */
const childrenFrames = (root: OutlineElement): OutlineElement[] => {
  const out: OutlineElement[] = [];
  const visit = (element: OutlineElement): void => {
    for (const child of element.children) {
      if (child.kind !== 'element') continue;
      if (isBrowserFrameOwner(child)) out.push(child);
      else visit(child);
    }
  };
  visit(root);
  return out;
};

export const parseBrowserFramePath = (value: unknown): BrowserFrameOwner[] | undefined => {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_DEPTH) return undefined;
  const path: BrowserFrameOwner[] = [];
  for (const input of value) {
    const part = typeof input === 'string' ? { name: input } : input as Record<string, unknown> | null;
    if (!part || typeof part !== 'object' || Array.isArray(part) || Object.keys(part).some(key => key !== 'name' && key !== 'src')) return undefined;
    const name = nameOf(part.name);
    const src = typeof part.src === 'string' ? pageAddress(part.src) : undefined;
    if (part.name !== undefined && name === undefined || part.src !== undefined && src === undefined || name === undefined && src === undefined) return undefined;
    path.push({ ...(name !== undefined ? { name } : {}), ...(src !== undefined ? { src } : {}) });
  }
  return path;
};

const matchPath = (root: OutlineElement, path: readonly BrowserFrameOwner[]): OutlineElement | undefined => {
  let current = root;
  for (const part of path) {
    const matches = childrenFrames(current).filter(element => {
      const owner = ownerOf(element);
      return (part.name === undefined || owner.name === part.name) && (part.src === undefined || owner.src === part.src);
    });
    if (matches.length !== 1) return undefined;
    current = matches[0]!;
  }
  return current;
};

/** Associate an acted ref or an explicitly bound child handle with observed owner elements.
 * A null path records a frame whose owner cannot be identified uniquely. */
export const observedBrowserFrame = (html: string, target: { ref: string } | { page: string }):
  { path: readonly BrowserFrameOwner[] | null; url?: string } | undefined => {
  const key = 'ref' in target ? 'ref' : 'page';
  const sought = 'ref' in target ? target.ref : target.page;
  if (!html.includes(key + '="' + sought + '"')) return undefined;
  const root = parseInspectHtml(html);
  let found: OutlineElement[] | undefined;
  let duplicate = false;
  const visit = (element: OutlineElement, frames: OutlineElement[]): void => {
    const ancestry = isBrowserFrameOwner(element) ? [...frames, element] : frames;
    if (attr(element, key) === sought && (key === 'ref' || isBrowserFrameOwner(element))) {
      if (found !== undefined) duplicate = true;
      found = key === 'ref' ? frames : ancestry;
    }
    for (const child of element.children) if (child.kind === 'element') visit(child, ancestry);
  };
  visit(root, []);
  if (found === undefined || found.length === 0) return undefined;
  const path = duplicate ? undefined : parseBrowserFramePath(found.map(ownerOf));
  const leaf = found.at(-1)!;
  return {
    path: path && matchPath(root, path) === leaf ? path : null,
    url: pageAddress(attr(leaf, 'src')),
  };
};

export const bindBrowserFrame = (html: string, path: readonly BrowserFrameOwner[]): { page: string; url: string } | undefined => {
  const frame = matchPath(parseInspectHtml(html), path);
  if (!frame) return undefined;
  const page = attr(frame, 'page');
  const url = attr(frame, 'data-recued-frame-url');
  return page && url && pageAddress(url) ? { page, url } : undefined;
};
