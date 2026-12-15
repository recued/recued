import { parseInspectHtml } from './page-outline.js';

export interface BrowserSitemap {
  kind: 'sitemapindex' | 'urlset';
  locations: string[];
  locations_complete: boolean;
  document_url?: string;
}

export function sitemapAddress(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2_048 || !/^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i.test(value)
    || !URL.canParse(value)) return;
  const url = new URL(value);
  if (!url.username && !url.password) return url.href;
}

export function isBrowserSitemap(value: unknown): value is BrowserSitemap {
  if (!value || typeof value !== 'object') return false;
  const { kind, locations, locations_complete } = value as Record<string, unknown>;
  return (kind === 'sitemapindex' || kind === 'urlset') && typeof locations_complete === 'boolean'
    && Array.isArray(locations) && locations.length <= 20 && locations.every(address => sitemapAddress(address) !== undefined);
}

/** Only the Bridge's native XML snapshot carries this structured field.
 *  Page prose, including lookalike serialized results, stays plain text. */
export function readBrowserSitemap(html: string): BrowserSitemap | undefined {
  if (!html.startsWith('<body data-recued-document-content-type=') || !html.includes(' data-recued-sitemap="')) return;
  const body = parseInspectHtml(html).children[0];
  if (body?.kind !== 'element' || body.tag !== 'body') return;
  const encoded = body.attrs['data-recued-sitemap'];
  if (typeof encoded !== 'string' || encoded.length > 6_500) return;
  try {
    const sitemap: unknown = JSON.parse(encoded);
    if (isBrowserSitemap(sitemap)) return sitemap;
  } catch { /* The XML text remains readable without structured evidence. */ }
}

export interface BrowserSitemapRead {
  url: string;
  browser: string;
  at: number;
  observation_id: string;
  sitemap?: BrowserSitemap;
}

/** Coverage is relative to one captured index and subsequent receipts on its
 *  own browser. A parsed empty shard is verified membership. */
export function sitemapTraversalCoverage(reads: readonly BrowserSitemapRead[]) {
  const order = [...reads].sort((left, right) => left.at - right.at);
  const index = order.reverse().find(read => read.sitemap?.kind === 'sitemapindex');
  if (!index?.sitemap) return;
  const latest = new Map<string, BrowserSitemapRead>();
  for (const read of order) if (read.at > index.at && read.browser === index.browser && !latest.has(read.url)) {
    latest.set(read.url, read);
  }
  const required = new Map<string, { index_position: number; url: string }>();
  for (const [position, url] of index.sitemap.locations.entries()) {
    const key = sitemapAddress(url)!;
    if (!required.has(key)) required.set(key, { index_position: position + 1, url });
  }
  const unverified = [...required].flatMap(([key, { index_position, url }]) => {
    const receipt = latest.get(key);
    return receipt?.sitemap?.kind === 'urlset' && receipt.sitemap.locations_complete ? [] : [{
      index_position,
      ...(url.length <= 180 ? { url } : {}),
      status: receipt ? 'membership_unverified' : 'no_retained_read',
      ...(receipt ? { observation_id: receipt.observation_id } : {}),
    }];
  });
  const index_locations_complete = index.sitemap.locations_complete && !latest.has(index.url);
  return {
    index_url: index.sitemap.document_url ?? index.url,
    index_observation_id: index.observation_id,
    complete: index_locations_complete && unverified.length === 0,
    index_locations_complete,
    listed_shards: required.size,
    verified_shards: required.size - unverified.length,
    unverified_shards: unverified.length,
    unverified_shard_examples: unverified.slice(0, 3),
    note: 'Complete means the captured index and each of its listed shards have verified sitemap membership. An empty parsed sitemap verifies its shard. Positions are one-based in the referenced index’s locations list.',
  };
}
