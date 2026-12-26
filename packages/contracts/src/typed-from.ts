/** D-423 P3b — where a number came from that a held browser write types into a page: an email of the last hour, or a page
 *  the same app has read. The server finds it while the write is held (`mail-typed-source.ts`) and writes the sentences;
 *  every surface shows them as they are, and opens the email by its mailbox and record.
 *
 *  Never the number itself: it may go into a field whose text an ask does not show, and an ask is read in Telegram, Slack
 *  and email too. A code that stands in the email's subject is covered there. */

export interface TypedFromSource {
  /** "This number came by email at 10:42: “Your security code”, from no-reply@bank.example." */
  readonly words: string;
  readonly email?: { readonly slug: string; readonly record_id: string };
  /** What that email says around a sign-in code, the code covered: "your security code is •••. It confirms this payment: …". */
  readonly says?: string;
}

export interface TypedFrom {
  readonly sources: readonly TypedFromSource[];
  /** One of them is a sign-in code that has just come. No answer that lets the same go again is offered for it but its own
   *  (`browserCodePassKey`). */
  readonly sign_in_code?: true;
  /** Why it asks where the owner lets these writes run: a sign-in code that has just come asks there too. */
  readonly why?: string;
  /** The email whose sign-in code a yes types. The owner's card shows the code itself, read from the email as it is drawn
   *  (`ServerPendingAsk.email_code`). */
  readonly code_in?: { readonly slug: string; readonly record_id: string };
  /** D-423 P3c — the step of a held sequence that names a sign-in code and holds none: a yes types this one there. */
  readonly step?: number;
}

/** The sources one ask names, at most: a page has one field for a code, and a batch rarely more than one page. */
export const TYPED_FROM_MAX = 3;

const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const emailOf = (value: unknown): { slug: string; record_id: string } | undefined => {
  const email = value as { slug?: unknown; record_id?: unknown } | null | undefined;
  return text(email?.slug) && text(email?.record_id) ? { slug: email.slug, record_id: email.record_id } : undefined;
};

/** Read back from a checkpoint's or an ask's stored JSON; undefined for anything this version cannot read. */
export const readTypedFrom = (value: unknown): TypedFrom | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { sources, sign_in_code, why, code_in, step } = value as Record<string, unknown>;
  if (!Array.isArray(sources)) return undefined;
  const read = sources.flatMap((one: unknown): TypedFromSource[] => {
    if (one === null || typeof one !== 'object') return [];
    const { words, email, says } = one as { words?: unknown; email?: unknown; says?: unknown };
    if (!text(words)) return [];
    const from = emailOf(email);
    return [{ words, ...(from !== undefined ? { email: from } : {}), ...(text(says) ? { says } : {}) }];
  }).slice(0, TYPED_FROM_MAX);
  if (read.length === 0) return undefined;
  const code = emailOf(code_in);
  return { sources: read, ...(sign_in_code === true ? { sign_in_code } : {}), ...(text(why) ? { why } : {}),
    ...(code !== undefined ? { code_in: code, ...(Number.isInteger(step) ? { step: step as number } : {}) } : {}) };
};
