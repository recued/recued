/** A list or a record in words: "In-app, Slack" for `["in_app","slack"]`, "Status: open" for `{"status":"open"}`.
 *
 *  ⛔ WHY. Until 2026-12-25 a result page showed both the way a program writes them. 68 shipped recipes said where their notice
 *  went as `["in_app","slack"]`, and 628 others had a service's whole answer on their page as one long line of JSON.
 *
 *  Only what a person looks at is written so. What an AI, an email or a message gets comes from contracts'
 *  `interpolationText`, and a step's result stays what it is. */
import { humanizeAskField, isPlainRecord, isTechnicalLink, isTempFileRef, LIST_VOCABULARIES, serviceDateText } from '@recued/contracts';

/** Writes one plain value. `name` is the field it stands in, when it stands in one. */
export type WritePlain = (value: unknown, name?: string) => string;

export interface PlainField {
  /** Where it is in the record, as a table's column names it: `status.code`. */
  readonly path: string;
  /** What it is called: "Status code". */
  readonly label: string;
  /** Its own key, `code`, and the words before it, "status". */
  readonly name: string;
  readonly within: string;
  readonly value: unknown;
}

type Json = Readonly<Record<string, unknown>>;
export { isPlainRecord };
/** Nothing in it that says anything: `null`, `""`, `[]`, `{"error": null}`. */
export const saysNothing = (value: unknown): boolean => value === null || value === undefined
  || (typeof value === 'string' ? value.trim() === '' : typeof value === 'object' && Object.values(value).every(saysNothing));

/** A field's name as words: `createdAt` is "Created at", `status.code` "Status code". A name with a space in it is somebody's
 *  own, a column of their sheet, and stays; so does "E-mail". */
export const fieldWords = (name: string): string => (/\s|^\p{Lu}\p{Ll}*-/u.test(name) ? name : humanizeAskField(
  name.replace(/^_+/u, '').replace(/([a-z\d])([A-Z])|([A-Z])(?=[A-Z][a-z])/gu, '$1$3 $2').replace(/[A-Z][a-z]+/gu, (word) => word.toLowerCase())));

/** Names that only hold the fields, and are not said: `{result: {data: {status}}}` has a "Status". */
const HOLDERS: ReadonlySet<string> = new Set(['result', 'record', 'data', '_data', 'properties', 'attributes', 'fields', 'spec', 'metadata']);
/** What a program needs to go on: a row's own bookkeeping, and the addresses of other answers. */
const isPlumbing = (name: string, value: unknown): boolean => name === '_record' || name === '_links'
  || (Array.isArray(value) && value.length > 0 && value.every(isTechnicalLink));
/** The one value that a record is only there to hold: "Hello" of `{rendered: "Hello"}`, a draft of `{content: "Hi Ana, …"}`. */
const heldBy = (record: Json): readonly [name: string, value: unknown] | undefined => {
  const inside = Object.entries(record).filter(([, value]) => !saysNothing(value));
  return inside.length === 1 && /^(?:value|rendered|text|content|raw)$/u.test(inside[0]![0]) && !isPlainRecord(inside[0]![1]) ? inside[0] : undefined;
};

/** The fields of a record that say something, those of the records in it among them. A list is one field, an empty one too:
 *  "Errors: None" is an answer. With `named`, so is a record in it that has a name, as a table has no room for all of it.
 *  In a whole answer, listPage has already removed navigation. A list of links left there is itself a result. */
export const fieldsIn = (record: Json, named: boolean | 'answer' = false, path = '', within = ''): PlainField[] => {
  const entries = Object.entries(record).filter(([name, value]) => (named === 'answer' && name !== '_record' && Array.isArray(value))
    || (!isPlumbing(name, value) && (Array.isArray(value) || !saysNothing(value))));
  return entries.flatMap(([name, value]): PlainField[] => {
    const at = path === '' ? name : `${path}.${name}`, said = within === '' ? name : `${within}.${name}`;
    if (!isPlainRecord(value) || isTempFileRef(value)) return [{ path: at, label: fieldWords(said), name, within, value }];
    const held = heldBy(value);
    if (held !== undefined) return [{ path: `${at}.${held[0]}`, label: fieldWords(said), name, within, value: held[1] }];
    const holds = HOLDERS.has(name) || named === 'answer' && /^(?:pagination|paging|page_?info|pdm_pagination)$/iu.test(name)
      || (entries.length === 1 && Object.values(value).filter((one) => !saysNothing(one)).length > 1);
    if (named === true && !holds && recordName(value) !== undefined) return [{ path: at, label: fieldWords(said), name, within, value }];
    return fieldsIn(value, named, at, holds ? within : said);
  });
};

/** The fields that name a record, the best first: a person's first and last name are two. */
export const nameFields = (fields: readonly PlainField[]): readonly PlainField[] => {
  const own = fields.filter(({ within, value }) => within === '' && (typeof value === 'string' || typeof value === 'number'));
  const keyOf = ({ name }: PlainField): string => name.replace(/[^a-z\d]/giu, '').toLowerCase();
  const others = own.filter((field) => /name$/u.test(keyOf(field)));
  const first = (...names: readonly string[]): PlainField[] => names.flatMap((name) => own.filter((field) => keyOf(field) === name)).slice(0, 1);
  return [
    first('name', 'title', 'label', 'displayname', 'fullname', 'dealname'),
    [...first('firstname', 'givenname'), ...first('lastname', 'familyname', 'surname')],
    first('subject', 'filename', 'email', 'username', 'login'),
    // `cloud_name` is a cloud's. Of an alert's `acknowledging_username` and `event_type_name`, neither is the alert's.
    others.length === 1 ? others : [],
    first('message'),
  ].find((found) => found.length > 0) ?? [];
};

const nameIn = (fields: readonly PlainField[]): string | undefined => {
  const found = nameFields(fields);
  return found.length === 0 ? undefined : found.map(({ value }) => String(value)).join(' ');
};
/** What a record is called, when one of its fields says so. */
export const recordName = (record: Json): string | undefined => (isTempFileRef(record) ? record.filename : nameIn(fieldsIn(record)));

/** Names of times. A service often sends one as a number, and nothing else tells it from an id. */
const NAMES_A_TIME = /(?:^| )(?:at|on|date|time|timestamp|created|updated|modified|changed|expires|expiry|since|until|due|start|started|end|ended)$/iu;
export const plainWords: WritePlain = (value, name) => (typeof value === 'boolean' ? (value ? 'yes' : 'no')
  : (name !== undefined && NAMES_A_TIME.test(fieldWords(name)) ? serviceDateText(String(value)) : null) ?? String(value));

/** Where a notice went, `["in_app","slack"]`, in the words of the settings page. */
const channelNames = (list: readonly unknown[]): string[] | undefined => {
  const { choices, normalize } = LIST_VOCABULARIES.notification_channels!;
  const names = list.flatMap((one) => choices.find(({ value }) => value === normalize(one))?.label ?? []);
  return names.length === list.length ? names : undefined;
};

/** Of a record with more fields than this beside its name, a list on a card says the name alone. */
const MOST_BESIDE_A_NAME = 4;

/** Each entry of a list that says something. `whole` leaves nothing out. */
const entryWords = (list: readonly unknown[], write: WritePlain, whole: boolean): string[] => {
  const entries = list.filter((one) => !saysNothing(one));
  const inline = ({ label, name, value }: PlainField): string =>
    `${label}: ${Array.isArray(value) ? entryWords(value, write, whole).join(', ') || 'None' : isTempFileRef(value) ? value.filename : write(value, name)}`;
  const records = entries.map((one) => (isPlainRecord(one) && !isTempFileRef(one) ? fieldsIn(one) : []));
  const all = whole || records.every((fields) => fields.length - nameFields(fields).length <= MOST_BESIDE_A_NAME);
  return channelNames(entries) ?? entries.map((one, index) => {
    if (Array.isArray(one)) return entryWords(one, write, whole).join(', ');
    if (!isPlainRecord(one)) return write(one);
    const fields = records[index]!, name = isTempFileRef(one) ? one.filename : nameIn(fields), named = nameFields(fields);
    const rest = fields.filter((field) => !named.includes(field)).map(inline).join(', ');
    return name === undefined ? rest : all && rest !== '' ? `${name} (${rest})` : name;
  });
};

/** On one line, or each on its own: sentences, and what a comma would not tell apart. */
const LONG_ENTRY = 60;
const listWords = (list: readonly unknown[], write: WritePlain, whole: boolean): string => {
  const words = entryWords(list, write, whole);
  return words.length > 1 && words.some((one) => one.length > LONG_ENTRY || /[,\n]|[.!?]$/u.test(one)) ? words.map((one) => `• ${one}`).join('\n') : words.join(', ') || 'None';
};

/** A list or a record on a card: "In-app, Slack", or a line for each field, "Status: open". Of a list of large records it says
 *  the names, unless it is to be `whole`. */
export const cardWords = (value: object, write: WritePlain, whole = false): string => {
  if (Array.isArray(value)) return listWords(value, write, whole);
  if (isTempFileRef(value)) return value.filename;
  const only = heldBy(value as Json);
  if (only !== undefined) return Array.isArray(only[1]) ? listWords(only[1], write, whole) : write(only[1]);
  return fieldsIn(value as Json, whole ? 'answer' : false).map(({ label, name, value: held }) => {
    const words = Array.isArray(held) ? listWords(held, write, whole) : isTempFileRef(held) ? held.filename : write(held, name);
    return `${label}:${words.startsWith('• ') ? '\n' : ' '}${words}`;
  }).join('\n') || '—';
};

/** As many as a table's cell has room for: "Ana Ruiz, Tom Berg (+4 more)". */
const CELL_ROOM = 80;
const inACell = (words: readonly string[], room: number, between = words.some((one) => one.includes(',')) ? '; ' : ', '): string => {
  let shown = 1;
  while (shown < words.length && words.slice(0, shown + 1).join(between).length <= room) shown += 1;
  return `${words.slice(0, shown).join(between)}${shown < words.length ? ` (+${words.length - shown} more)` : ''}` || '—';
};

/** A list or a record in a table's cell, where there is room for a few words: names, or how many.
 *  @param room `Infinity` where the rest is nowhere else, on a visitor's page. */
export const cellWords = (value: object, write: WritePlain, room = CELL_ROOM): string => {
  if (Array.isArray(value)) {
    const entries = value.filter((one) => !saysNothing(one));
    const names = entries.map((one) => (Array.isArray(one) ? undefined : isPlainRecord(one) ? recordName(one) : write(one)));
    return names.includes(undefined) ? `${entries.length} item${entries.length === 1 ? '' : 's'}` : inACell(channelNames(entries) ?? names as string[], room);
  }
  const only = heldBy(value as Json);
  if (only !== undefined) return typeof only[1] === 'object' ? cellWords(only[1] as object, write, room) : write(only[1]);
  return recordName(value as Json) ?? inACell(fieldsIn(value as Json).filter(({ value: held }) => !saysNothing(held))
    .map(({ label, name, value: held }) => `${label}: ${typeof held === 'object' ? cellWords(held as object, write, room) : write(held, name)}`), room, ', ');
};
