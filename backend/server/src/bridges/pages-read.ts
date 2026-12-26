/** D-423 P3b — the pages each reader has read in its browser in the last hour, for the question a held write asks: the
 *  number it types may stand on one of them, a webmail's say, whose emails Recued does not store.
 *
 *  Who reads is the AI app by its contract, or one conversation, or a run on its own, and only that reader's own writes are
 *  compared with them (`mail-typed-source.ts`). In memory only, as text, a few pages each: nothing here is stored, sent or
 *  shown. */

export interface PageRead { readonly url: string; readonly title: string; readonly text: string; readonly at: number }

export interface PagesRead {
  /** This run reads as this reader. */
  readAs(run_id: string, reader: string): void;
  /** A page it read; one it only acted on comes with no `html`, and nothing is found on it. */
  record(run_id: string, page: { readonly url: string; readonly title?: unknown; readonly html: string }): void;
  /** The newest first. */
  of(reader: string): readonly PageRead[];
}

/** An AI app as a reader, by its contract. */
export const appReader = (contract_id: string): string => `app:${contract_id}`;

export const PAGES_READ_KEPT_MS = 60 * 60_000;
const PAGES_EACH = 12, READERS = 20, RUNS = 1_000, LONGEST = 40_000;

/** What the page's HTML shows as words: its attributes left out, so a number typed into a field is not found there. */
const shownText = (html: string): string => html.replace(/<[^<>]*>/g, ' ').replace(/&(?:nbsp|#160|#xa0);/gi, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, LONGEST);

const oldestOut = <K, V>(kept: Map<K, V>, most: number): void => {
  while (kept.size > most) kept.delete(kept.keys().next().value as K);
};

export const createPagesRead = (now: () => number = Date.now): PagesRead => {
  const readers = new Map<string, string>();
  const pages = new Map<string, PageRead[]>();
  const fresh = (reader: string): PageRead[] => (pages.get(reader) ?? []).filter((page) => page.at > now() - PAGES_READ_KEPT_MS);
  return {
    readAs(run_id, reader) {
      readers.delete(run_id);
      readers.set(run_id, reader);
      oldestOut(readers, RUNS);
    },
    record(run_id, { url, title, html }) {
      const reader = readers.get(run_id);
      if (reader === undefined) return;
      const read: PageRead = { url, title: typeof title === 'string' ? title : '', text: shownText(html), at: now() };
      const before = fresh(reader).filter((page) => page.url !== read.url || page.text !== read.text);
      pages.delete(reader);
      pages.set(reader, [read, ...before].slice(0, PAGES_EACH));
      oldestOut(pages, READERS);
    },
    of: fresh,
  };
};

/** The process's, as the browser's other in-memory registries are: one server, one owner. */
export const processPagesRead: PagesRead = createPagesRead();
