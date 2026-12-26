/** What a person typed, as part of a file's name: what a system refuses in one becomes a space, and it ends in no dot. */
const fileNamePart = (text: string): string =>
  Array.from(text.normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/gu, ' ').trim())
    .slice(0, 60).join('').replace(/[. ]+$/u, '');

/** `payment-INV-104-Mara Lind-2026-12-20.html`: what the file is, then what tells it from the next one. An empty part is left
 *  out. The customer's copies were called `payment-3f2a91c04b7de815.html`. */
export const fileNameOf = (kind: string, parts: readonly (string | null | undefined)[], extension: string): string =>
  `${[kind, ...parts.map((part) => fileNamePart(part ?? ''))].filter(Boolean).join('-')}.${extension}`;

/** The day `at` falls on in `timeZone` (without one, this browser's), as a file's name carries it: `2026-12-20`. */
export const fileNameDay = (at: number, timeZone?: string): string =>
  new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) }).format(at);
