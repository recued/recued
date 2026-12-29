/** Saved draft access uses the calling principal's ordinary operation grants.
 * A draft method never requests or decides a future approval. */
import { parseMailDraftDelete, parseMailDraftUpdate, RpcError, type StepMeta } from '@recued/contracts';
import type { MailDraftPrincipal, MailDraftStore } from './storage/mail-drafts.js';
import type { PreapprovalOrigin } from './preapproval-model.js';
import type { createPreapprovalOriginAuthority } from './preapproval-origin-authority.js';
import type { OpAdmissionGate } from './op-admission-gate.js';
import { formatIsoWithOffset } from './collections/calendar/iso-offset.js';
import { createPreapprovalRequestOrigin } from './preapproval-request-origin.js';

export type MailDraftMethod = 'create' | 'get' | 'list' | 'update' | 'delete';
export const createMailDraftService = (deps: {
  store: MailDraftStore; authority: ReturnType<typeof createPreapprovalOriginAuthority>;
  gate: OpAdmissionGate; origin: Parameters<typeof createPreapprovalRequestOrigin>[0];
  /** The zone a recipe or an AI is told the time in. */
  serverTimeZone: () => string | undefined;
}) => {
  /** D-264 — `op` is derivable from the method for the CRUD five, and an
   *  explicit override for `export`, which reads a draft under its own
   *  authority rather than under `core.mail.draft.read`.
   *
   *  ⚠ One grant, not two. Exporting necessarily reads the named draft, so
   *  demanding `read` as well would be the same permission asked twice —
   *  and would make `export` alone unusable, which is the narrower grant a
   *  careful owner would want to give. */
  const principalFor = (origin: PreapprovalOrigin, op: string): MailDraftPrincipal =>
    ({ owner_id: deps.origin.ownerId, contract_id: origin.mode === 'contract' ? origin.contract_id : null,
      validate() {
        deps.authority.resolve(origin, op);
        if (!deps.gate.isOpGranted(origin.source, op)) throw new RpcError('op_not_granted', 'This caller cannot access saved drafts with that operation.', 403);
      } });
  const principal = (origin: PreapprovalOrigin, method: MailDraftMethod): MailDraftPrincipal =>
    principalFor(origin, `core.mail.draft.${method === 'get' || method === 'list' ? 'read' : method}`);
  return {
    principal,
    contentForUpdate(draftId: string, revision: number, meta: StepMeta) {
      const origin = createPreapprovalRequestOrigin(deps.origin, meta, 'core.mail.draft.update');
      return deps.store.contentForUpdate(draftId, revision, principal(origin, 'update'));
    },
    prepareUndoRestore: deps.store.prepareUndoRestore,
    /** D-264 — the principal a `core.mail.draft.save-to-mailbox` runs under. */
    saveToMailboxPrincipal: (origin: PreapprovalOrigin): MailDraftPrincipal =>
      principalFor(origin, 'core.mail.draft.save-to-mailbox'),
    owner<M extends MailDraftMethod>(method: M, raw: unknown, origin: PreapprovalOrigin) {
      return deps.store[method](raw, principal(origin, method)) as ReturnType<MailDraftStore[M]>;
    },
    async kernel(method: Exclude<MailDraftMethod, 'list'>, raw: unknown, meta: StepMeta | undefined) {
      const op = `core.mail.draft.${method === 'get' ? 'read' : method}`;
      const origin = createPreapprovalRequestOrigin(deps.origin, meta, op);
      const draft = await deps.store[method](raw, principal(origin, method));
      return !('sent' in draft) || !draft.sent ? draft
        : { ...draft, sent: { ...draft.sent, at: formatIsoWithOffset(Date.parse(draft.sent.at), deps.serverTimeZone() ?? 'UTC') } };
    },
  };
};
export type MailDraftService = ReturnType<typeof createMailDraftService>;

/** Resolve only for an approval comparison or just before the local write. The request's
 *  identity contains the field names and revision, never a copy of the saved message. */
export const draftForChange = (
  args: Readonly<Record<string, unknown>>, meta: StepMeta, read: MailDraftService['contentForUpdate'],
) => {
  const { keep, ...change } = args;
  const whole = keep === undefined ? parseMailDraftUpdate(args) : undefined;
  const { draft_id, expected_revision } = whole ?? parseMailDraftDelete({ draft_id: args.draft_id, expected_revision: args.expected_revision });
  const before = read(draft_id, expected_revision, meta);
  if (!before) throw new RpcError('mail_draft_stale', 'The draft changed. Reload before saving or scheduling.', 409);
  if (whole) return { before, request: whole };
  const content = change.content;
  if (!Array.isArray(keep) || !content || typeof content !== 'object' || Array.isArray(content)
    || keep.some(key => typeof key !== 'string' || Object.hasOwn(content, key))) {
    throw new RpcError('BAD_INPUT', 'Invalid saved draft fields.', 400);
  }
  const kept = Object.fromEntries(keep.filter(key => Object.hasOwn(before, key)).map(key => [key, before[key]]));
  return { before, request: parseMailDraftUpdate({ ...change, content: { ...content, ...kept } }) };
};
