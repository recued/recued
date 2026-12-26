/** A reminder about the documents a client still owes, with an upload link made for it (2026-12-24).
 *
 *  Whoever has an upload link can open its page, so Recued shows a link it made once and stores a mark of its secret,
 *  never the link. "Chase the missing documents" therefore had to be given one by hand. Here the server makes the link and
 *  sends the email that carries it in one step.
 *
 *  ⛔ THE SECRET STANDS IN THE EMAIL AND NOWHERE ELSE. A step's answer is stored with its run, and an AI reads it; a step
 *  that made the link and handed it to a second one that sends would have written it down twice. So the text comes in with
 *  `DOCUMENT_REMINDER_LINK_MARK` where the link goes, and the run, the question about it, the audit trail and the answer
 *  all hold those words. What a mail provider says when it refuses a message can quote the message: that is not kept either
 *  (`withoutWithheld`).
 *
 *  ⛔ A LINK NOBODY WAS SENT DOES NOT STAY OPEN. It is made after everything that can be checked was, and closed again when
 *  the email provably did not go out. When nobody knows whether it did, the link stays: the client may be holding it. The
 *  owner is asked ("Did this email go out?"), and "It did not" closes it (`closeUnsent`).
 *
 *  THE SAME LIST GOES OUT ONCE A WEEK, as long as its link works. The email's send claim names the documents, and the link
 *  remembers the claim it went out under and when the list is due again. Until then a second reminder of the same
 *  documents sends nothing; then it is a new reminder with a new link, under a claim of its own. The week counts from when
 *  the run asked the owner, not from their yes: a schedule that asks every Monday goes on doing so after an answer that
 *  came on Tuesday.
 *
 *  THE OWNER CAN GIVE A LINK instead. That email makes none, and goes out once for each list of documents, as it always
 *  has: Recued cannot tell when a link that somebody made elsewhere ends. The one kind of email counts for the other, and
 *  so does an email that an older version of the recipe sent.
 *
 *  THE CLIENT'S OLDER LINKS RUN TO THEIR OWN END beside the new one. Closing them would leave a client who opens last
 *  week's email at a dead page, and an upload under way there would fail. A document can be handed in through either: only
 *  the upload started last is taken (`canReceive`).
 *
 *  ⛔ A LINK IS FOR THE ADDRESS IT WENT TO (2026-12-25). Once the owner corrects the client's address, the link a reminder
 *  took to the old one opens nothing: whoever reads mail there is somebody else, and the page names the client and their
 *  documents. It is judged when the link is used, as a closed request is, so it holds however the address was changed. */

import { createHash } from 'node:crypto';

import {
  DAY_MS, DOCUMENT_CHECKLIST_ITEM_MAX, DOCUMENT_REMINDER_LINK_MARK, DOCUMENT_REMINDER_NEW_LINK, DROP_LINK_EXPIRY_DAYS_DEFAULT, RpcError,
  isMailReconciliationId, isMailSendClaimDelivered, isMailSendClaimReclaimable, mergeValueLabels,
  type ApprovalValueLabels, type DocumentReminderResult, type DocumentReminderStatus, type MailSendClaim,
} from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';

import { withoutWithheld } from './collections/mail/withheld-text.js';
import { mailSendClaimNeedsOwner } from './mail-send-outcome-ask.js';
import { named } from './reception-document-arrivals.js';
import { sameAddress, type DocumentReminderRequest, type ReceptionDocumentUploads } from './reception-document-uploads.js';
import type { reminderLinkDoor } from './reception-rpc-handler.js';
import type { MailSendClaimStore } from './storage/mail-send-claim-store.js';

/** How long a list keeps the next one like it back: a week, less these hours. A schedule that runs every week starts
 *  seconds before last week's link ends: with a full week the client would hear every second week. */
const DUE_AGAIN_MS = (DROP_LINK_EXPIRY_DAYS_DEFAULT - 0.5) * DAY_MS;
/** However late the owner's yes came, a client is left alone this long after an email. */
const REST_MS = 3 * DAY_MS;
/** The most papers a question names. */
const OWES_MAX = 8;
/** An email with the owner's own link can name more than a page of ours lists, and so can the look before any email. */
const DOCUMENT_MAX = 100;

export interface DocumentReminderLook {
  /** The document request, by its record's id. */
  request: string;
  /** The documents the email names, by their records' ids: the page behind a new link lists these and no others. */
  documents: string[];
  /** The owner's own upload link, for an email that carries that one and no new one. */
  link?: string;
}

export interface DocumentReminderInput extends DocumentReminderLook {
  /** The client's address, as the owner is shown it. Refused unless it is the request's own. */
  to: string;
  sender_mail_instance: string;
  subject: string;
  /** Plain text, with `DOCUMENT_REMINDER_LINK_MARK` where the new link goes, or the owner's link in its place. */
  body: string;
  /** When the run began that sends this, or was due, when its schedule missed that time. It may have waited for the
   *  owner's yes since. Now, when nothing says. */
  asked_at?: number;
  recipe_id?: string;
  step_id?: string;
}

/** The mail side of a reminder, given by the dispatcher. */
export interface DocumentReminderMail {
  send(message: { instance: string; to: string[]; subject: string; body_text: string; reconciliation_id: string;
    recipe_id?: string; step_id?: string }, internal: { before_dispatch?: () => void; withhold?: string }): Promise<{ message_id: string; sent_at: number }>;
  /** The mailbox's own address: who asks, on the client's page, while the owner has given no name. */
  address(instance: string): string;
  /** "Did this email go out?" */
  askWhetherItWentOut(reconciliation_id: string): Promise<void>;
}

const refused = (message: string) => new RpcError('conflict', message, 409);
const invalid = (message: string) => new RpcError('bad_request', message, 400);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** The send claims a list of documents can have gone out under: its first; a second for an email with the owner's own link
 *  when the first went to an address the owner has corrected since, or had a link of ours; and the one of version 26.12.14
 *  and before. The later emails with a new link add its endpoint to the first. */
const claimsOfList = (request: string, documents: readonly string[], address: string) => {
  const list = `${request}.${sha256([...documents].sort().join(','))}`;
  const first = `cdi.chase2.${list}`;
  return { first, second: `${first}.${sha256(address.trim().toLowerCase()).slice(0, 16)}`, released: `cdi.chase.${list}` };
};

export const createDocumentReminders = (deps: {
  uploads: Pick<ReceptionDocumentUploads, 'readReminder' | 'readOwed' | 'makeReminderLink' | 'openReminderLink' | 'canHandOver'>;
  claims: Pick<MailSendClaimStore, 'get'>;
  door: ReturnType<typeof reminderLinkDoor>;
  now: () => number;
}) => {
  const { uploads, claims, door } = deps;

  /** One reminder of a request at a time: a second waits for the first and then finds that it went. */
  const running = new Map<string, Promise<unknown>>();
  const oneAtATime = <T>(request: string, work: () => Promise<T>): Promise<T> => {
    const turn = (running.get(request) ?? Promise.resolve()).then(work);
    const settled = turn.catch(() => undefined);
    running.set(request, settled);
    void settled.then(() => { if (running.get(request) === settled) running.delete(request); });
    return turn;
  };

  type Reminded = DocumentReminderRequest & { items: NonNullable<DocumentReminderRequest['items']> };
  const read = ({ request, documents }: DocumentReminderLook, most = DOCUMENT_MAX): Reminded => {
    if (!documents.length || documents.length > most || new Set(documents).size !== documents.length) {
      throw invalid(`Name between 1 and ${most} documents of the request, each once.`);
    }
    const found = uploads.readReminder(request, documents);
    if (!found) throw new RpcError('not_found', 'That document request is no longer there, so nothing was sent.', 404);
    if (!found.open) throw refused('That document request is closed, so nothing was sent.');
    if (!found.items) {
      throw refused('The missing documents of this request changed after this reminder was written, so nothing was sent. Run it again for the current list.');
    }
    return { ...found, items: found.items };
  };

  /** Whether the email under this claim went out, or may have. */
  const mayBeOut = (claim: MailSendClaim | null): claim is MailSendClaim => claim !== null && !isMailSendClaimReclaimable(claim.status);

  /** The reminder of these documents that this client has, or may have, and that no new one follows yet: its link still
   *  works, or it took a link the owner gave. Before an email with the owner's own link: any there was. */
  const earlier = (found: DocumentReminderRequest, { request, documents, link: own }: DocumentReminderLook):
    { claim: MailSendClaim; link_ends_at: number | null } | undefined => {
    const { first, second, released } = claimsOfList(request, documents, found.client_email);
    const ours = found.links.filter(link => link.reminder_id === first || link.reminder_id.startsWith(`${first}.`));
    const others = [first, second, released].filter(id => !ours.some(link => link.reminder_id === id));
    for (const { id, link } of [...ours.map(link => ({ id: link.reminder_id, link })), ...others.map(id => ({ id, link: undefined }))]) {
      const claim = claims.get(id);
      if (!mayBeOut(claim) || !sameAddress(claim.recipient, found.client_email)) continue;
      const link_ends_at = link?.works ? link.expires_at : null;
      const due_at = link ? (link.works ? link.due_at : 0) : (claim.sent_at ?? claim.updated_at) + DUE_AGAIN_MS;
      if (own !== undefined || due_at > deps.now()) return { claim, link_ends_at };
    }
  };

  /** The email under this claim did not go out, so nobody has the link it carried. */
  const closeUnsent = async (reconciliation_id: string): Promise<void> => {
    if (mayBeOut(claims.get(reconciliation_id))) return;
    const link = uploads.openReminderLink(reconciliation_id);
    if (link !== undefined) await door.close(link);
  };

  const sentBefore = ({ claim, link_ends_at }: NonNullable<ReturnType<typeof earlier>>) => ({
    message_id: claim.provider_message_id ?? '', sent_at: claim.sent_at ?? claim.updated_at, already_sent: true as const, link_ends_at,
  });

  const send = async (input: DocumentReminderInput, mail: DocumentReminderMail): Promise<DocumentReminderResult> => {
    const found = read(input, input.link === undefined ? DOCUMENT_CHECKLIST_ITEM_MAX : DOCUMENT_MAX);
    if (!found.client_email || !sameAddress(input.to, found.client_email)) {
      throw refused('This reminder is addressed to someone other than the client on the request, so nothing was sent.');
    }
    const { link: own } = input;
    if (own !== undefined && !/^https:\/\/\S+$/u.test(own)) throw invalid('An upload link of your own starts with https://.');
    if (own === undefined ? !input.body.includes(DOCUMENT_REMINDER_LINK_MARK)
      : !input.body.includes(own) || input.body.includes(DOCUMENT_REMINDER_LINK_MARK)) {
      throw invalid(`Write ${DOCUMENT_REMINDER_LINK_MARK} in the email where the client's new upload link goes, or your own link in its place.`);
    }
    const before = earlier(found, input);
    if (before && isMailSendClaimDelivered(before.claim.status)) return sentBefore(before);
    if (before) {
      const { claim } = before;
      const ended = mailSendClaimNeedsOwner(claim, deps.now());
      if (ended) await mail.askWhetherItWentOut(claim.reconciliation_id);
      throw new IngredientError('MAIL_SEND_CLAIM_UNRESOLVED', ended
        ? `Recued cannot tell whether its last reminder to ${claim.recipient} went out, so it sends no second one on its own. It has asked you: `
          + 'answer under the bell, and if it did not go out, the next run sends a new one.'
        : `A reminder to ${claim.recipient} started moments ago and has not finished, so Recued does not start another. Try again in a few minutes.`,
      { slug: input.sender_mail_instance, claim_status: claim.status });
    }
    if (found.handed_in.length === input.documents.length) throw refused('Every document on this reminder has arrived and waits for your look, so nothing was sent.');

    // A link whose email never went out, left by a server that stopped in between: nobody has it.
    for (const link of found.links) if (link.works && !mayBeOut(claims.get(link.reminder_id))) await door.close(link.endpoint_id);

    const { first, second } = claimsOfList(input.request, input.documents, found.client_email);
    const taken = claims.get(first);
    const due_at = Math.max((input.asked_at ?? deps.now()) + DUE_AGAIN_MS, deps.now() + REST_MS);
    const made = own !== undefined ? undefined
      : uploads.makeReminderLink(found, door.options(), mail.address(input.sender_mail_instance), due_at, endpoint_id => {
        const id = taken === null ? first : `${first}.${endpoint_id}`;
        if (!isMailReconciliationId(id)) throw invalid('That document request cannot be reminded by email.');
        return id;
      });
    const firstIsFree = taken === null || sameAddress(taken.recipient, found.client_email) && !found.links.some(link => link.reminder_id === first);
    const reconciliation_id = made?.reminder_id ?? (firstIsFree ? first : second);
    const secret = made && new URL(made.share_url_once).searchParams.get('t')!;
    try {
      if (made) await door.made(made.endpoint_id);
      const sent = await mail.send({
        instance: input.sender_mail_instance, to: [found.client_email], subject: input.subject,
        body_text: made ? input.body.replaceAll(DOCUMENT_REMINDER_LINK_MARK, () => made.share_url_once) : input.body,
        reconciliation_id,
        ...(input.recipe_id !== undefined ? { recipe_id: input.recipe_id } : {}),
        ...(input.step_id !== undefined ? { step_id: input.step_id } : {}),
      }, made ? {
        withhold: secret,
        before_dispatch: () => {
          if (!uploads.canHandOver(made.endpoint_id)) {
            throw refused('The request or its new upload link was closed before the email left, so nothing was sent.');
          }
        },
      } : {});
      return { message_id: sent.message_id, sent_at: sent.sent_at, already_sent: false, link_ends_at: made?.expires_at ?? null };
    } catch (error) {
      const claim = claims.get(reconciliation_id);
      if (!mayBeOut(claim)) await closeUnsent(reconciliation_id);
      else if (!isMailSendClaimDelivered(claim.status)) await mail.askWhetherItWentOut(reconciliation_id);
      throw secret === undefined ? error : withoutSecret(error, secret);
    }
  };

  return {
    /** At the owner's desk, no new link and no email. Compare the same remaining list that the
     * reminder would actually send. Even a send whose outcome is unknown rules out a nudge. */
    forToday(look: DocumentReminderLook) {
      const found = read(look);
      const remaining = look.documents.filter(id => !found.handed_in.includes(id)).slice(0, DOCUMENT_CHECKLIST_ITEM_MAX);
      const due = remaining.length > 0 && !!found.client_email.trim()
        && !earlier(found, { request: look.request, documents: remaining });
      return { handed_in: found.handed_in, due };
    },
    /** Whether a reminder of these documents is due, and which of them it would ask for in vain, before anyone is asked
     *  about one. */
    status(look: DocumentReminderLook): DocumentReminderStatus {
      const found = read(look);
      const before = earlier(found, look);
      return { message_id: null, sent_at: null, link_ends_at: null, already_sent: false,
        ...(before && isMailSendClaimDelivered(before.claim.status) ? sentBefore(before) : {}), handed_in: found.handed_in };
    },
    send: (input: DocumentReminderInput, mail: DocumentReminderMail): Promise<DocumentReminderResult> =>
      oneAtATime(input.request, () => send(input, mail)),
    /** For the owner's own word that an email did not go out ("Did this email go out?"). */
    closeUnsent,
    /** Whom a reminder of this request goes to, as its question says it: "Ana Ruiz (ana@client.example)". */
    client(request: string): string | undefined {
      const found = uploads.readReminder(request, []);
      return found?.client_email ? `${found.client_name} (${found.client_email})` : undefined;
    },
    /** What that client still has to send, as the owner calls it: "Passport and Payslip". Undefined when nothing is left. */
    owes(request: string): string | undefined {
      return named(uploads.readOwed(request), OWES_MAX) || undefined;
    },
    /** How the owner knows what a held reminder names, for its question: whose request it is, and each document. */
    labels({ request, documents }: Pick<DocumentReminderLook, 'request' | 'documents'>): Record<'request' | 'documents', Record<string, string>> | undefined {
      const found = uploads.readReminder(request, documents);
      return found ? {
        request: { [request]: [found.client_name, found.matter].filter(Boolean).join(', ') },
        documents: Object.fromEntries((found.items ?? []).map(item => [item.id, item.label])),
      } : undefined;
    },
  };
};

export type DocumentReminders = ReturnType<typeof createDocumentReminders>;

const isDocumentReminder = (ingredient_slug: string | undefined): boolean =>
  ingredient_slug?.replace(/^recued\//u, '') === 'mail-document-reminder-send';

/** The question before a run (D-402 §7.5) says where things go when a setting decides it. The request a reminder is about
 *  decides its client, and whether the owner gave a link decides if a new one is made. A value only the run finds is still
 *  a reference here, and adds nothing: which papers the email will name is such a value, so the question says what the
 *  client still owes. A step that fixes the papers shows them itself. */
export const documentReminderSaid = (
  ingredient_slug: string, args: Readonly<Record<string, unknown>>, reminders: (() => DocumentReminders) | undefined,
): { label: string; where?: string } | undefined => {
  if (!isDocumentReminder(ingredient_slug)) return undefined;
  const { request, documents, upload_link = DOCUMENT_REMINDER_NEW_LINK } = args;
  let client: string | undefined;
  if (typeof request === 'string' && !request.includes('{{')) {
    try {
      client = reminders?.().client(request);
      const owes = client && (!Array.isArray(documents) || JSON.stringify(documents).includes('{{')) ? reminders?.().owes(request) : undefined;
      if (owes) client += `, who still owes ${owes}`;
    } catch { /* the question names what was read, or the action alone */ }
  }
  return { label: `Send a document reminder${upload_link === DOCUMENT_REMINDER_NEW_LINK ? ' with a new upload link' : ''}`,
    ...(client ? { where: `to ${client}` } : {}) };
};

/** Those names for the question about a held reminder, one or several (`ApprovalValueLabels`). A request that cannot be
 *  read costs its name, never the question. */
export const heldDocumentReminderLabels = (
  ingredient_slug: string | undefined, calls: readonly unknown[], reminders: (() => DocumentReminders) | undefined,
): ApprovalValueLabels | undefined => {
  if (reminders === undefined || !isDocumentReminder(ingredient_slug)) return undefined;
  return calls.reduce<ApprovalValueLabels | undefined>((known, call) => {
    const { request, documents } = (call ?? {}) as Partial<Record<keyof DocumentReminderLook, unknown>>;
    if (typeof request !== 'string' || !Array.isArray(documents)) return known;
    try { return mergeValueLabels(known, reminders().labels({ request, documents: documents.filter(id => typeof id === 'string') })); }
    catch { return known; }
  }, undefined);
};

/** Every text an error carries: its own, its details' and those of the error behind it. */
const textsOf = (value: unknown, seen = new Set<unknown>()): string[] => {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  return [...(value instanceof Error ? [value.message, value.stack, value.cause] : []), ...Object.values(value)]
    .flatMap(part => textsOf(part, seen));
};
/** The failure as the run may keep it: as it is, or, when it quotes the link, its code and whether the email went. */
const withoutSecret = (error: unknown, secret: string): unknown => {
  const quoted = textsOf(error).find(text => withoutWithheld(text, secret) !== text);
  if (quoted === undefined) return error;
  const message = withoutWithheld(quoted, secret);
  if (error instanceof RpcError) return new RpcError(error.code, message, error.status);
  if (!(error instanceof IngredientError)) return new Error(message);
  return new IngredientError(error.code, message, error.details?.not_sent === true ? { not_sent: true } : {});
};
