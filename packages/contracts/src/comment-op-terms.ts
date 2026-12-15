/** D-410 slice 12g, its first part — Recued's own declarations for the comment ops of its YouTube pack (§3.3, §12 slice
 *  12g; ruling 35).
 *
 *  Held here, by operation id, for slice 8's reason (`vendor-op-terms.ts`): a pack whose ops carry terms needs a server
 *  that reads them, so declaring them in the shipped JSON would keep YouTube's pack off every older server, and these
 *  hold for the pack as owners installed it already. Explicit terms in a pack still win (`operationTermsOf`).
 *
 *  What each does, as YouTube's reference says (read 2026-12-13):
 *  - `comment.reply` posts a reply under a comment, which anyone can read: a Reply whose counterparty is the public, so
 *    inside an AI automation it asks every time and the owner's yes teaches nothing (`reachesPublic`), whatever its cell.
 *  - `comment_thread.create` posts a new comment under a video: a Send to the public, asking every time likewise.
 *  - `comment.moderate` is how a channel removes someone else's comment: `rejected` hides it and its replies for good
 *    ("can't be changed to published"), and `banAuthor` adds its author to the channel's banned users. A Delete, and
 *    Change access, which asks every time everywhere until the owner lifts it. Its terms cannot follow its arguments, so
 *    a hold for review is declared as the ban it can be: a declaration only ever asks more.
 *  - `comment.delete` deletes only the caller's own comment ("Only the comment's author can call this method"): a Delete
 *    of the owner's own reply.
 *
 *  A declaration only ever asks more or refuses: a pack whose operation id matched one of these by accident would gain an
 *  ask, never lose one. */
import type { OpTermDeclaration } from './op-terms.js';

/** What a public comment says, as each op's own argument holds it: what it discloses and what it promises. */
const saying = (arg: string) => ({
  discloses: { from: [{ arg }] },
  measure: { kind: 'count' },
  promises: { from: [{ arg }] },
}) as const;

export const RECUED_COMMENT_OP_DECLARATIONS: Readonly<Record<string, readonly OpTermDeclaration[]>> = {
  // The same Discord operation can post a new message or reply. A case's narrower Reply is decided at its card.
  'recued-core/discord.channel.message.send': [{
    term: 'send', counterparty: { kind: 'public' }, ...saying('body.content'), purpose: { is: 'outreach' },
  }],
  'recued-core/youtube.comment.reply': [{
    term: 'reply', counterparty: { kind: 'public' }, ...saying('body.snippet.textOriginal'), purpose: { is: 'answer' },
    settles: { record: 'message', from: { arg: 'body.snippet.parentId' } },
  }],
  'recued-core/youtube.comment_thread.create': [{
    term: 'send', counterparty: { kind: 'public' }, ...saying('body.snippet.topLevelComment.snippet.textOriginal'),
    purpose: { is: 'outreach' },
  }],
  // Whom a ban shuts out is the comment's author, whom no argument names: left out, so Change access is never in
  // pattern (§3.4, 1), as Stripe's charge refund leaves out whom it refunds.
  'recued-core/youtube.comment.moderate': [
    { term: 'delete', record: { from: [{ arg: 'query.id' }] } },
    { term: 'change_access', changes_later_actions: { changes: 'access' } },
  ],
  'recued-core/youtube.comment.delete': [{ term: 'delete', record: { from: [{ arg: 'query.id' }] } }],
};

/** Recued's own declaration for one of YouTube's comment ops, by the op's id, if it holds one. */
export const recuedCommentOpDeclaration = (operationId: unknown): readonly OpTermDeclaration[] | undefined =>
  typeof operationId === 'string' && Object.prototype.hasOwnProperty.call(RECUED_COMMENT_OP_DECLARATIONS, operationId)
    ? RECUED_COMMENT_OP_DECLARATIONS[operationId] : undefined;
