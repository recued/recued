/** A service may leave an end cursor even on its last page. Read the evidence together, before
 *  a recipe selects just the rows or a renderer turns paths into labels. Only the display copy loses the paging fields. */
export const isPlainRecord = (value: unknown): value is RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value);
/** A link with a title, name or any other information can itself be a result. */
export const isTechnicalLink = (value: unknown): value is RecordValue => isPlainRecord(value) && 'href' in value && 'rel' in value
  && Object.keys(value).every((key) => /^(?:href|rel|type|method)$/u.test(key));

export const MAY_HAVE_MORE = 'This is one page of the list. There may be more.';
export const HAS_MORE = 'This is one page of the list. There is more.';

type RecordValue = Readonly<Record<string, unknown>>;
type Place = 'answer' | 'meta' | 'paging' | 'links' | 'cursors';
interface Evidence {
  end?: boolean;
  more?: boolean;
  possible?: boolean;
  forward?: boolean;
}

const keyOf = (key: string): string => key.replace(/[_-]/gu, '').toLowerCase();
const integer = (value: unknown): number | undefined => {
  const n = typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
};
const nonblank = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const hasToken = (value: unknown): boolean => nonblank(value) || integer(value) !== undefined;
const address = (value: unknown): boolean => nonblank(value)
  && /^(?:https?:\/\/[^\s/]|(?:\/|\.\.?\/|\?|[\w./-]+\?|[\w.-]+\.[\w-]+\/)\S)\S*$/iu.test(value.trim());
const navigation = /^(?:first|self|last|prev|previous|next)$/u;

/** A single record can have its own navigation links without being a page of a list. */
const resultList = (value: unknown): boolean => Array.isArray(value) && (value.length === 0 || !value.every(isTechnicalLink));
const hasList = (record: RecordValue): boolean => Object.entries(record).some(([key, value]) =>
  resultList(value) || /^(?:_?data|results?|_embedded)$/iu.test(key) && isPlainRecord(value) && Object.values(value).some(resultList));

const nextLink = (value: unknown, seen: Evidence): void => {
  seen.forward = true;
  const target = isPlainRecord(value) ? value.href ?? value.url ?? value.uri ?? value.path ?? value.link : value;
  if (address(target)) seen.more = true;
};

const withoutTechnicalLinks = (list: readonly unknown[], seen?: Evidence): readonly unknown[] => {
  if (!list.some(isTechnicalLink)) return list;
  return list.filter((one) => {
    if (!isTechnicalLink(one)) return true;
    if (seen && one.rel === 'next') nextLink(one.href, seen);
    return false;
  });
};

/** next_page can be a number, an address or an opaque continuation (CockroachDB).
 *  A number inside next.page is a GitBook token. */
const nextPage = (value: unknown, seen: Evidence): void => {
  nextLink(value, seen);
  const token = isPlainRecord(value) ? value.page ?? value.offset ?? value.starting_after ?? value.cursor : value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) seen.more ||= value > 0;
  else if (hasToken(token)) seen.possible = true;
};

/** Counting from zero or one only changes the conclusion at page count minus one. */
const numbered = (record: RecordValue, seen: Evidence): void => {
  const page = integer(record.page ?? record.currentpage ?? record.pagenumber);
  const count = integer(record.pagecount ?? record.totalpages ?? record.possiblepages ?? record.pagestotal);
  if (page === undefined || count === undefined) return;
  if (page >= count) seen.end = true;
  else if (page === count - 1) seen.possible = true;
  else seen.more = true;
};

const FLAG = /^(?:hasmore|hasnext|hasnextpage|moredataavailable|moreitemsincollection|morerecords|more)$/u;
const LAST = /^(?:islast|islastpage|endofstream)$/u;
const TOKEN = /^(?:next(?:page)?(?:cursor|token|offset|marker)|aftercursor|cursornext|continu(?:ation|e)token|nextstarting(?:from|after)|seekpositionfornext)$/u;
const POSITION = /^(?:cursor|(?:start|end|current|before|prev|previous)cursor|cursor(?:start|end)|(?:prev|previous)(?:page)?token|pagetoken|firstpage|lastpage|(?:prev|previous)page|hasprev(?:ious)?(?:page)?|seekpositionforcurrent)$/u;
const SIZE = /^(?:page|currentpage|pagenumber|pagesize|perpage|itemsperpage|pagecount|totalpages|pagestotal|possiblepages)$/u;
const URL = /^(?:(?:first|last|prev|previous|next)(?:page)?(?:uri|url|link)|afterurl|@odata\.nextlink)$/u;

/** A bare "next" may be an instruction. GitBook gives next.page, Aiven a database cursor,
 *  Shortcut a search link beside total and data, and Elasticsearch a cursor beside remaining. */
const nextToList = (value: unknown, siblings: RecordValue): boolean =>
  address(value) || 'previous' in siblings || 'prev' in siblings || 'databases' in siblings
  || 'hasmore' in siblings || 'hasnextpage' in siblings || 'remaining' in siblings
  || 'total' in siblings && Array.isArray(siblings.data) && !(typeof value === 'string' && /\s/u.test(value.trim()))
  || isPlainRecord(value) && ('page' in value || 'href' in value || 'starting_after' in value || 'cursor' in value);

/** Short names such as next, first and limit need the rest of the answer to tell what they mean. */
const isMark = (key: string, value: unknown, siblings: RecordValue, place: Place, seen: Evidence): boolean => {
  if ((FLAG.test(key) || LAST.test(key)) && (key !== 'more' || typeof value === 'boolean')) {
    seen.forward = true;
    if (typeof value === 'boolean') {
      const more = LAST.test(key) ? !value : value;
      if (more) seen.more = true;
      else seen.end = true;
    }
    return true;
  }
  if (TOKEN.test(key) || key === 'after' && (place === 'cursors' || place === 'paging')) {
    seen.forward = true;
    if (hasToken(value)) seen.possible = true;
    return true;
  }
  if (URL.test(key)) {
    if (key.includes('next') || key === 'afterurl') nextLink(value, seen);
    return true;
  }
  if (key === 'nextpage' || key === 'next' && (place !== 'answer' || nextToList(value, siblings))) {
    nextPage(value, seen);
    // HubSpot puts after inside an explicit next page. An after cursor on its own is less certain.
    if (place === 'paging' && key === 'next' && isPlainRecord(value) && hasToken(value.after)) seen.more = true;
    return true;
  }
  if (POSITION.test(key) || SIZE.test(key) && (key !== 'page' || integer(value) !== undefined)) return true;
  if (place === 'paging' && /^(?:note|all|limit|offset|start|end|before|lastitem|previousstartingbefore)$/u.test(key)) return true;
  if (place === 'links' && key === 'note' || place === 'cursors' && key === 'before') return true;
  if (key !== 'next' && navigation.test(key) && (place === 'links' || place === 'paging' || 'next' in siblings || 'prev' in siblings
    || 'more' in siblings || address(value) && (place === 'meta' || key === 'previous'))) return true;
  if (/^(?:start|end|uri)$/u.test(key) && ('nextpageuri' in siblings || 'firstpageuri' in siblings)) return true;
  if (/^(?:firstid|lastid)$/u.test(key) && ('hasmore' in siblings || 'firstid' in siblings && 'lastid' in siblings)) return true;
  if (key === 'startindex' && 'itemsperpage' in siblings) return true;
  return (key === 'offset' || key === 'limit') && ('offset' in siblings && 'limit' in siblings
    || 'nextcursor' in siblings || 'cursors' in siblings || 'hasmore' in siblings);
};

const within = (key: string, value: RecordValue): Place => {
  if (/^(?:pagination|pdmpagination|paging|pageinfo|page|pages)$/u.test(key)) return 'paging';
  if (/^(?:meta|metadata|responsemetadata|additionaldata|info|searchparameters)$/u.test(key)) return 'meta';
  if (key === 'cursors') return 'cursors';
  if (key === 'links' || key === 'link' && 'next' in value) return 'links';
  return 'answer';
};

/** Read paging fields on records outside the list. A row can have fields of its own called page or next. */
const withoutMarks = (record: RecordValue, seen: Evidence, place: Place, local: boolean, depth = 0): RecordValue => {
  if (depth > 32) return record;
  const beside = place !== 'answer' || hasList(record);
  const entries = Object.entries(record);
  const siblings = Object.fromEntries(entries.map(([name, value]) => [keyOf(name), value]));
  if (beside) numbered(siblings, seen);
  const kept: Array<[string, unknown]> = [];
  for (const [name, value] of entries) {
    const key = keyOf(name);
    if (Array.isArray(value)) {
      const rest = withoutTechnicalLinks(value, beside && key === 'links' ? seen : undefined);
      if (rest.length > 0 || value.length === 0) kept.push([name, rest]);
      continue;
    }
    if (beside && isMark(key, value, siblings, place, seen)) continue;
    if (!isPlainRecord(value)) { kept.push([name, value]); continue; }
    const childPlace = beside ? within(key, value) : 'answer';
    // When a recipe selects one list, only its paging metadata belongs to it. A sibling
    // connection can carry its own list and point in the opposite direction.
    if (local && childPlace === 'answer') { kept.push([name, value]); continue; }
    const child = withoutMarks(value, seen, childPlace, local, depth + 1);
    if (child === value || Object.keys(child).length > 0) kept.push([name, child]);
  }
  return kept.length === entries.length && kept.every(([name, value]) => value === record[name]) ? record : Object.fromEntries(kept);
};

/** The original object if there were no marks. A null note means the service answered the
 *  paging question, so no generic warning is needed. */
export const listPage = (answer: object, scope: 'whole' | 'local' = 'whole'): { value: object; note: string | null | undefined } => {
  const seen: Evidence = {};
  const value = isPlainRecord(answer) ? withoutMarks(answer, seen, 'answer', scope === 'local') : Array.isArray(answer) ? withoutTechnicalLinks(answer) : answer;
  if (seen.end) return { value, note: null };
  if (seen.more) return { value, note: HAS_MORE };
  if (seen.possible) return { value, note: MAY_HAVE_MORE };
  return { value, note: seen.forward ? null : undefined };
};
