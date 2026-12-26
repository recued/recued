/** 2026-12-25 — the code Recued numbers a record with, in an answer that leaves the app.
 *
 *  A workflow's result names the record it made by its code, for what comes next, and an answer repeats it. Seen on a
 *  phone: "Grace Miller — £850.00 against her contract, receipt rec_350e5e8d-dfce-4146-a195-341e730913cc", in all 20
 *  answers kept from asking for two rents to be written down. Nobody can use it there. So it goes where it only stands
 *  beside what the answer says, with the words that call it a receipt: after a comma or a dash, in brackets, as a sentence
 *  or a line of its own.
 *
 *  Where it is what the answer says ("The receipt's id is rec_…", a list of nothing but codes) it stays, and so does one
 *  with a word beside it this file does not know: a name or "not paid" is never lost. ⛔ Only a code of this shape, which
 *  Recued alone gives: an order's number, a commit or a bank's reference is the person's. The stored answer keeps it, for
 *  the app and for the next turn, which works with it.
 *
 *  The id of an email, an event or a file goes the same way ("mail:8fa09f…", "Reference: mail:8fa09f…"). */

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** "rec_…", or with the kind of record before it, "rental_contract/rec_…"; "mail:…". Never a part of an address or a file's name. */
const SHAPE = `(?:(?:[a-z][a-z0-9_]*/)?(?:[a-z][a-z0-9]*_)+${UUID}|(?:mail|cal|file):[0-9a-f]{32})`;
const RECORD_CODE = new RegExp(`(?<![\\w/.#@\`-])(?<tick>\`?)${SHAPE}\\k<tick>(?![\\w/@\`-]|\\.\\w)`, 'gu');
const ONLY_CODE = new RegExp(`^\`${SHAPE}\`$`, 'u');

/** Whether an answer holds one. */
export const holdsRecordCode = (text: string): boolean => text.search(RECORD_CODE) !== -1;
/** A piece of code ("`rec_…`") that is nothing else. */
export const isRecordCodeAlone = (code: string): boolean => ONLY_CODE.test(code);

/** What an answer calls such a code, in the languages answers come in: a noun stands right before it, with small words
 *  around. A word this list does not have keeps the code, and itself. */
const NOUN = '(?:(?:receipt|record|payment|contract|reference|ref|id|number|code|entr(?:y|ie)|invoice|quote|job|visit|booking|order|task|note|expense|customer|tenant|unit|e-?mail|message|event|file)s?'
  + '|no(?=\\.)|nr|n\\.?[°º]|beleg(?:e|nummer)?|quittung(?:en|snummer)?|zahlung(?:en)?|eintrag|vertrag|datensatz|nummer|kennung|referenz'
  + '|nachricht(?:en)?|correos?|mensajes?|courriels?|messaggi[o]?|berichten?|邮件|郵件|メール'
  + '|recibos?|registros?|pagos?|pagamentos?|contratos?|refer[eê]ncias?|n[uú]mero|reçus?|enregistrement|paiements?|contrats?|référence|numéro'
  + '|ricevut[ae]|registrazion[ei]|pagament[oi]|contratt[oi]|riferiment[oi]|bon(?:nen)?|kwitanties?|betaling(?:en)?|contracten|kenmerk'
  + '|pokwitowani[ea]|paragon|numer|квитанци[яию]|номер|收据|收據|编号|編號|領収書|番号|영수증|번호|[a-z]+_[a-z_]+)';
/** What joins it to the words before it: "recorded as receipt rec_…". */
const JOINS = '(?:as|under|with|mit|als|unter|con|como|sous|avec|com|met|onder)';
const SMALL = `(?:${JOINS}|the|its|their|new|internal|and|der|die|das|und|la|el|le|y|et)`;

// A noncharacter, which no text carries: a code's number between two of them.
const MARK = '\u{fdd3}';
const ONE = `${MARK}\\d+${MARK}`;
const CODES = `${ONE}(?:[ \\t]*(?:[,;&+/·、]|and|und|y|et|en|e|i|и|和)?[ \\t]*${ONE})*`;
const GAP = '(?:[ \\t.:：#*_-]+|(?=\\P{Script=Latin}))';
const NAMED = `[*_]{0,3}(?:(?:${SMALL}|${NOUN})${GAP})*${NOUN}${GAP}${CODES}[*_]{0,3}`;
const PART = `(?:${NAMED}|${CODES})`;
const PARTS = `[ \\t]*${PART}(?:[ \\t]*[,;][ \\t]*${PART})*[ \\t]*[,;]?[ \\t]*`;
const CLAUSE_ENDS = '(?=[ \\t]*(?:$|[.,;:!?…)\\]，。；、—–·]|-[ \\t]))';

const IN_BRACKETS = new RegExp(`[ \\t]*(?:\\(${PARTS}\\)|\\[${PARTS}\\](?!\\())`, 'giu');
const OPENS_BRACKET = new RegExp(`(?<=[([][ \\t]*)${NAMED}[ \\t]*[,;·—–][ \\t]*`, 'giu');
const ASIDE = new RegExp(`(?:[ \\t]*(?:[,;·，；、—–]|(?<=[ \\t])-(?=[ \\t]))[ \\t]*|[ \\t]+(?=${JOINS}[ \\t]))${NAMED}${CLAUSE_ENDS}`, 'giu');
const OF_ITS_OWN = new RegExp(`(^[ \\t>]*(?:(?:[-+*•]|\\d{1,9}[.)])[ \\t]+)?|[.!?…]["'”»)*_]*[ \\t]+|。)${NAMED}[ \\t]*(?:[.!。]["'”»)]*[ \\t]*|$)`, 'giu');

const HAS_WORDS = /[\p{L}\p{N}]/u;
const LIST_ITEM = /^\s*(?:[-+*•]|\d{1,9}[.)])(?:\s|$)/u;
const ANNOUNCES = /[:：][\s*_]*$/u;

interface Line { readonly was: string; readonly text: string; readonly emptied: boolean }

/** One paragraph or list. A line that held nothing but a code goes; where that is all there was to read under what
 *  announced it ("The receipts:"), the person asked for the codes, and the lines stay. */
const keptLines = (block: readonly Line[], above: string): string[] => {
  const left = block.filter((line) => !line.emptied);
  const askedFor = left.length > 0 ? left.every((line) => ANNOUNCES.test(line.text))
    : ANNOUNCES.test(above) || block.some((line) => LIST_ITEM.test(line.was));
  return askedFor ? block.map((line) => (line.emptied ? line.was : line.text)) : left.map((line) => line.text);
};

/** An answer without them. Code blocks are the caller's to take out first. */
export const withoutRecordCodes = (answer: string): string => {
  const codes: string[] = [];
  const marked = answer.replace(RECORD_CODE, (code) => `${MARK}${codes.push(code) - 1}${MARK}`);
  if (codes.length === 0) return answer;
  const lines = marked.split('\n').map((was): Line => {
    if (!was.includes(MARK)) return { was, text: was, emptied: false };
    const text = was.replace(IN_BRACKETS, '').replace(OPENS_BRACKET, '').replace(ASIDE, '').replace(OF_ITS_OWN, '$1');
    return text === was ? { was, text, emptied: false }
      : { was, text: text.trimEnd(), emptied: !HAS_WORDS.test(text.replace(LIST_ITEM, '')) };
  });
  if (lines.every((line) => line.text === line.was)) return answer;
  const out: string[] = [];
  for (let at = 0; at < lines.length;) {
    let end = at;
    while (end < lines.length && lines[end]!.was.trim() !== '') end += 1;
    if (end === at) { out.push(lines[at]!.text); at += 1; continue; }
    out.push(...keptLines(lines.slice(at, end), out.findLast((line) => line.trim() !== '') ?? ''));
    at = end;
  }
  const text = out.join('\n').replace(/\n{3,}/gu, '\n\n').trim();
  return (HAS_WORDS.test(text) ? text : marked).replace(new RegExp(`${MARK}(\\d+)${MARK}`, 'gu'), (_whole, at: string) => codes[Number(at)]!);
};
