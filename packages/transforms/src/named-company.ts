/** Whether a text names a company: "Nordwerk GmbH" in "Nordwerk opens a plant" (`contains_any` with `company_names`).
 *
 *  ⛔ WHY. A web search nearly always finds something, also for a company that no page is about: "Halvorsen Marine Supplies",
 *  which doesn't exist, got a boat restoration, a marina and a Norwegian one-person firm (Exa, 2027-01-01). A workflow's AI
 *  can't tell: it is not shown the customer's name. Given headlines about other firms, two models reported them as the
 *  customer's own in 15 of 15 cases, with a confidence of 0.9 or more.
 *
 *  ⛔ In doubt it is not named. What this misses is one headline less; a wrong one is a false statement about somebody. */
import { deriveCompanyNorm, startsUnspacedWord } from '@recued/contracts';

/** Legal forms that `deriveCompanyNorm` leaves, and the "&" of "GmbH & Co. KG". */
const MORE_FORMS = new Set(['se', 'nv', 'pty', 'pte', 'llp', 'lp', 'spa', 'ug', 'asa', 'oyj', 'aps', 'kgaa', 'and']);

/** The words of a text, each as it is written, accents left out: a headline writes "Nestle". "S.A." and "U.S." are one word. */
const wordsOf = (text: string): string[] => text.normalize('NFKD').replace(/\p{M}+/gu, '').replaceAll('&', ' and ')
  .replace(/(?<=(?:^|[^\p{L}\p{N}])\p{L})\.(?=\p{L}(?![\p{L}\p{N}]))/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** The name as people say it. "Coffee Company" and "Tiffany & Co." stay whole: what would be left stands in any headline. */
const saidName = (company: string): string[] => {
  const name = wordsOf(company);
  const isForm = (word: string): boolean => (/^co(?:mpany)?$/u.test(word)
    ? name.filter((one) => !/^(?:the|and)$/iu.test(one)).length > 2 : deriveCompanyNorm(word) === null || MORE_FORMS.has(word));
  while (name.length > 0 && isForm(name.at(-1)!.toLowerCase())) name.pop();
  return name;
};

export const namesCompany = (text: string, company: string): boolean => {
  // No spaces to tell words by: as any other term.
  if ([...company].some(startsUnspacedWord)) return text.includes(company.trim());
  const words = wordsOf(text); const name = saidName(company);
  return name.length > 0 && words.some((_, at) => name.every((word, n) => words[at + n]?.toLowerCase() === word.toLowerCase())
    // "Target closes nine stores", and not "Fed misses inflation target".
    && (name.length > 1 || words[at] === name[0] || /\p{Lu}/u.test(words[at]!)));
};
