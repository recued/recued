/** D-423 P3c — do an email's sender and a web page belong to the same organisation?
 *
 *  Recued offers to type a sign-in code from an email, for one tap, only on a page of whoever sent it: a page that passes
 *  itself off as a bank's asks for the bank's code, and one tap would hand it over. There is no public suffix list here, so
 *  this is a heuristic, and it says no where it does not know. A no costs the tap and nothing else: the owner types the code
 *  by hand, as before. */

/** A country's second level, under which an organisation takes three labels (`example.co.uk`): the common ones, everywhere… */
const SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'gob', 'go', 'gov', 'mil', 'ne', 'net', 'or', 'org']);
/** …and each country's own. Never everywhere: `web.de` and `info.nl` are names of their own. */
const COUNTRYS_OWN: Readonly<Record<string, string>> = {
  at: 'gv', au: 'asn id', br: 'adv app art blog dev eco eng ind inf jus leg med mp nom pro srv tv', fr: 'asso gouv nom tm', hk: 'idv', id: 'biz desa my sch web',
  in: 'firm gen ind nic res', jp: 'ad ed gr lg', kr: 'es hs kg ms pe re sc', nz: 'geek govt health iwi kiwi maori school', pl: 'biz info waw',
  th: 'in mi', tr: 'av bel biz dr gen info k12 pol tel web', tw: 'idv', ua: 'dp in kharkov kiev kyiv lviv odessa pp', uk: 'ltd me nhs plc police sch',
  uy: 'gub', za: 'law nom school web',
};

/** The organisation a host's name belongs to: its last two labels, or three under a country's second level. `mx1.bank.co.uk` →
 *  `bank.co.uk`. An IP address and a name with one label are their own. ⚠ An organisation under a suffix this does not know
 *  (`example.github.io`) reads as the suffix's. */
export const siteOrgOf = (host: string): string => {
  const labels = host.toLowerCase().split('.').filter((label) => label !== '');
  if (labels.length <= 2 || /^\d+$/.test(labels[labels.length - 1]!)) return labels.join('.');
  const tld = labels[labels.length - 1]!, second = labels[labels.length - 2]!;
  return labels.slice(tld.length === 2 && (SECOND_LEVEL.has(second) || COUNTRYS_OWN[tld]?.split(' ').includes(second) === true) ? -3 : -2).join('.');
};

/** Companies that send their codes from one of their names and ask for them on another. */
const ONE_COMPANY = [
  'microsoft.com live.com microsoftonline.com office.com outlook.com', 'facebook.com facebookmail.com instagram.com meta.com', 'x.com twitter.com',
  'apple.com icloud.com', 'anthropic.com claude.ai claude.com', 'openai.com chatgpt.com', 'dropbox.com dropboxmail.com',
  'docusign.com docusign.net', 'notion.com notion.so', 'slack.com slackhq.com', 'steampowered.com steamcommunity.com', 'yahoo.com yahoo-inc.com', 'zoom.com zoom.us',
  'amazon.com amazon.ae amazon.ca amazon.co.jp amazon.co.uk amazon.com.au amazon.com.be amazon.com.br amazon.com.mx amazon.com.tr amazon.de amazon.es'
    + ' amazon.fr amazon.ie amazon.in amazon.it amazon.nl amazon.pl amazon.sa amazon.se amazon.sg signin.aws',
  'ebay.com ebay.at ebay.be ebay.ca ebay.ch ebay.co.uk ebay.com.au ebay.de ebay.es ebay.fr ebay.ie ebay.it ebay.nl ebay.pl',
].map((names) => names.split(' '));

/** Pages under a company's own name that anyone can put up: a form there is not the company's. */
const ANYONES_PAGE = new RegExp(`^(?:${[
  '(?:docs|drive|forms|groups|script|sites)\\.google\\.com', '(?:forms|sway)\\.(?:office|microsoft)\\.com', 'onedrive\\.live\\.com',
  '(?:.+\\.)?(?:airtable|jotform|typeform)\\.com', '(?!www\\.).+\\.(?:freshdesk|squarespace|substack|tumblr|weebly|wordpress|zendesk)\\.com',
].join('|')})$`);

/** Is this page (its host, without a port) the sender's own? `from` is the sender's address, or its domain. */
export const isSendersSite = (from: string, host: string): boolean => {
  const page = host.toLowerCase().replace(/\.$/, ''), sender = siteOrgOf(from.slice(from.lastIndexOf('@') + 1)), site = siteOrgOf(page);
  if (sender === '' || !sender.includes('.') || ANYONES_PAGE.test(page)) return false;
  return sender === site || ONE_COMPANY.some((names) => names.includes(sender) && names.includes(site));
};
