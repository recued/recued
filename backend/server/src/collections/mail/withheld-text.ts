/** What is kept of a mail provider's words about a message that carried a private link (2026-12-24,
 *  `document-reminders.ts`): whoever has such a link can open its page. A provider that refuses a message can quote it (a
 *  spam filter names the address it disliked), and its words go into the audit trail and the run. So a text that repeats the
 *  link is not kept at all; the error's code still says what went wrong. */
export const withoutWithheld = (text: string, secret: string | undefined): string =>
  secret !== undefined && repeats(text, secret)
    ? 'The mail provider’s words are not kept here, because they repeat the private link in the email.'
    : text;

/** As it is, broken over lines (a long line of an email's source ends in `=`; in JSON a line break is written `\n`), or
 *  inside the base64 a message travels in, which a quote can begin at any letter of. */
const repeats = (text: string, secret: string): boolean =>
  text.replace(/=?(?:\\r|\\n|\s)+/gu, '').includes(secret)
  || (text.match(/[\w+/-]{40,}/gu) ?? []).some(run => [0, 1, 2, 3].some(at => Buffer.from(run.slice(at), 'base64').includes(secret)));
