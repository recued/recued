/** Which columns of a list hold nothing but codes. The app leaves them out, with a tick to bring them back
 *  (`apps/webclient/src/recipes/result-code-columns.ts` has the why, D-282 B7); a visitor's page puts them last.
 *
 *  🔑 DECIDED BY WHAT THE CELLS HOLD, not by the column's name. `receipt_id` is the order number an Etsy shop goes by, `id` is
 *  `42` in one list and `rec_d6460f8a-…` in the next, and `contract_ref` names no id at all. The name only widens what counts:
 *  a long number is a code under "Deal ID" and an order number under "Order". */
import { tableFieldValue } from './table-field.js';

export interface ResultCodeColumnProbe {
  readonly field: string;
  readonly label: string;
  /** A schema-derived column's declared kind. */
  readonly kind?: string | undefined;
}

/** `rec_…`, `task/rec_…`, `fsdp.hold.rec_…`, or a bare UUID. */
const UUID_CODE =
  /^(?:[a-z0-9]+[_./:-])*[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
/** A digest: `mail:…`, `sha256:…`. */
const DIGEST_CODE = /^(?:[a-z0-9-]+[_./:])*[0-9a-f]{32,}$/iu;
/** Longer than any id a vendor gives, and it bounds the patterns above. */
const LONGEST_CODE = 400;

/** The words of a column's label or path: `message.threadId` → "message thread id". */
const wordsOf = (text: string): string => text
  .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
  .replace(/[^A-Za-z0-9]+/gu, ' ')
  .trim()
  .toLowerCase();

const NAMES_AN_ID = /(?:^|\s)(?:id|ids|uuid|guid|gid|uid)$/u;
/** Columns whose point is the code: a person compares it, sends it or types it
 *  somewhere. */
const CODE_ON_PURPOSE =
  /(?:^|\s)(?:commit|sha|sha\d+|hash|digest|checksum|fingerprint|serial|key|token|code|reference|tracking)(?:\s|$)/u;

/** Letters and digits mixed at random, as in `18c2f3a9d2b1e7f0`, `C024BE91L` or
 *  `dQw4w9WgXcQ`. A name with a number in it (`gpt-5-mini-2026-08-07`,
 *  `INV-2026-0012`) changes from one to the other once or twice. */
const looksRandom = (run: string): boolean =>
  run.length >= 8 && (run.match(/\d+|\D+/gu)?.length ?? 0) >= 4;

/** Does this column hold nothing but codes? */
export const isResultCodeColumn = (
  column: ResultCodeColumnProbe,
  cells: readonly unknown[],
): boolean => {
  const label = wordsOf(column.label);
  const field = wordsOf(column.field);
  if (CODE_ON_PURPOSE.test(label) || CODE_ON_PURPOSE.test(field)) return false;
  const labelled = column.kind === 'id' || NAMES_AN_ID.test(label);
  const named = labelled || NAMES_AN_ID.test(field);
  let codes = 0;
  const lengths = new Set<number>();
  const others: string[] = [];
  for (const cell of cells.flat()) {
    if (cell === null || cell === undefined || cell === '') continue;
    if (typeof cell !== 'string' && typeof cell !== 'number') return false;
    const text = String(cell).trim();
    const isCode = text.length <= LONGEST_CODE && !/\s/u.test(text)
      && (UUID_CODE.test(text)
        || DIGEST_CODE.test(text)
        || (named && (text.startsWith('gid://')
          || text.split(/[^A-Za-z0-9]+/u).some(looksRandom)))
        || (labelled && /^\d{9,}$/u.test(text)));
    if (isCode) {
      codes += 1;
      lengths.add(text.length);
    } else if (!named || /[\s@]/u.test(text)) return false;
    else others.push(text);
  }
  // One in ten ids of a vendor such as Stripe or Airtable happens to look less
  // random than the rest. They are as long as the others, and without this a
  // list would show the column or not depending on its rows.
  return codes > 0 && codes >= others.length
    && others.every((text) => lengths.has(text.length));
};

/** The columns of one list the app leaves out. None when nothing but codes and
 *  buttons would be left: a list of codes is still better than an empty one. */
export const resultCodeColumns = <Column extends ResultCodeColumnProbe & {
  readonly type: 'text' | 'action';
  readonly format: string | undefined;
}>(
  columns: readonly Column[],
  rows: readonly unknown[],
  /** Fields the owner types into. */
  editable: ReadonlySet<string>,
): ReadonlySet<Column> => {
  const data = columns.filter((column) => column.type !== 'action');
  const codes = data.filter((column) => column.format === undefined
    && !editable.has(column.field)
    && isResultCodeColumn(column, rows.map((row) => tableFieldValue(row, column.field))));
  return new Set(codes.length < data.length ? codes : []);
};
